from __future__ import annotations

import asyncio
import json
import logging
import os
import urllib.request
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import asyncpg
import cv2
import mediapipe as mp
import numpy as np
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field

logger = logging.getLogger("driveaware")
MODEL_PATH = Path(os.getenv("DRIVEAWARE_MODEL_PATH", "/tmp/driveaware/face_landmarker.task"))
MODEL_URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
MAX_FRAME_BYTES = 3_000_000
pool: asyncpg.Pool | None = None
landmarker: mp.tasks.vision.FaceLandmarker | None = None
landmarker_lock = asyncio.Lock()


class SessionCreate(BaseModel):
    source: Literal["webcam", "video"]


class EventCreate(BaseModel):
    event_type: str = Field(min_length=1, max_length=80)
    detail: str = Field(default="", max_length=240)
    severity: Literal["info", "warning"]
    metrics: dict[str, float | bool | int | None] = Field(default_factory=dict)
    model_config = ConfigDict(extra="forbid")


def load_face_landmarker() -> mp.tasks.vision.FaceLandmarker:
    if not MODEL_PATH.exists():
        MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(MODEL_URL, MODEL_PATH)
    options = mp.tasks.vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(MODEL_PATH)),
        running_mode=mp.tasks.vision.RunningMode.IMAGE,
        num_faces=1,
        output_face_blendshapes=False,
        output_facial_transformation_matrixes=False,
    )
    return mp.tasks.vision.FaceLandmarker.create_from_options(options)


@asynccontextmanager
async def lifespan(_: FastAPI):
    global pool, landmarker
    database_url = os.getenv("DATABASE_URL")
    if database_url:
        try:
            pool = await asyncpg.create_pool(database_url, min_size=1, max_size=5, command_timeout=5)
        except Exception:
            logger.exception("Could not connect to the configured PostgreSQL database")
    try:
        landmarker = await asyncio.to_thread(load_face_landmarker)
    except Exception:
        logger.exception("Face Landmarker model could not be initialized; frame analysis will remain unavailable")
    yield
    if pool is not None:
        await pool.close()
    if landmarker is not None:
        landmarker.close()


app = FastAPI(title="DriveAware AI API", version="0.1.0", lifespan=lifespan)


def require_client_key(value: str | None) -> uuid.UUID:
    if not value:
        raise HTTPException(status_code=400, detail="A browser session key is required")
    try:
        return uuid.UUID(value)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid browser session key") from exc


def require_pool() -> asyncpg.Pool:
    if pool is None:
        raise HTTPException(status_code=503, detail="PostgreSQL is not configured or is unavailable")
    return pool


def vector_distance(a: object, b: object) -> float:
    return float(np.hypot(float(a.x) - float(b.x), float(a.y) - float(b.y)))


def measure_frame(data: bytes) -> dict[str, float | bool | int | None]:
    detector = landmarker
    if detector is None:
        raise HTTPException(status_code=503, detail="MediaPipe Face Landmarker is not ready")
    encoded = np.frombuffer(data, dtype=np.uint8)
    frame = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(status_code=400, detail="Frame is not a valid encoded image")
    height, width = frame.shape[:2]
    if width < 80 or height < 80:
        raise HTTPException(status_code=400, detail="Frame resolution is too small for analysis")
    if width * height > 4_000_000:
        raise HTTPException(status_code=413, detail="Frame resolution exceeds the 4 megapixel limit")
    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    result = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))
    if not result.face_landmarks:
        return {"face_detected": False, "ear": None, "mar": None, "eyes_closed": False, "yawning": False, "face_offset": None}
    points = result.face_landmarks[0]

    def ear(indexes: tuple[int, int, int, int, int, int]) -> float:
        a, b, c, d, e, f = (points[index] for index in indexes)
        horizontal = vector_distance(a, d)
        if horizontal < 1e-6:
            return 0.0
        return (vector_distance(b, f) + vector_distance(c, e)) / (2 * horizontal)

    eye_ratio = (ear((362, 385, 387, 263, 373, 380)) + ear((33, 160, 158, 133, 153, 144))) / 2
    mouth_width = vector_distance(points[78], points[308])
    mouth_ratio = vector_distance(points[13], points[14]) / max(mouth_width, 1e-3)
    offset = float(points[1].x) - 0.5
    return {
        "face_detected": True,
        "ear": round(eye_ratio, 3),
        "mar": round(mouth_ratio, 3),
        "eyes_closed": eye_ratio < 0.19,
        "yawning": mouth_ratio > 0.58,
        "face_offset": round(offset, 3),
        "frame_width": width,
        "frame_height": height,
    }


@app.get("/api/health")
async def health():
    return {"status": "ok", "database_ready": pool is not None, "face_model_ready": landmarker is not None, "frame_storage": False}


@app.post("/api/analyze/frame")
async def analyze_frame(frame: UploadFile = File(...)):
    if frame.content_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(status_code=415, detail="Upload an image frame in JPEG, PNG, or WebP format")
    content = await frame.read(MAX_FRAME_BYTES + 1)
    if len(content) > MAX_FRAME_BYTES:
        raise HTTPException(status_code=413, detail="Frame exceeds the 3 MB request limit")
    if not content:
        raise HTTPException(status_code=400, detail="Frame is empty")
    async with landmarker_lock:
        return await run_in_threadpool(measure_frame, content)


@app.post("/api/sessions", status_code=201)
async def create_session(payload: SessionCreate, x_driveaware_client: str | None = Header(default=None)):
    client_key = require_client_key(x_driveaware_client)
    db = require_pool()
    row = await db.fetchrow(
        "INSERT INTO driveaware_sessions (client_key, source) VALUES ($1, $2) RETURNING id, started_at, source, status",
        client_key,
        payload.source,
    )
    return dict(row)


@app.get("/api/sessions")
async def list_sessions(x_driveaware_client: str | None = Header(default=None), limit: int = 10):
    client_key = require_client_key(x_driveaware_client)
    db = require_pool()
    rows = await db.fetch(
        "SELECT s.id, s.started_at, s.ended_at, s.source, s.status, count(e.id)::int AS event_count "
        "FROM driveaware_sessions AS s LEFT JOIN driveaware_events AS e ON e.session_id = s.id "
        "WHERE s.client_key = $1 GROUP BY s.id ORDER BY s.started_at DESC LIMIT $2",
        client_key,
        max(1, min(limit, 50)),
    )
    return [dict(row) for row in rows]


@app.post("/api/sessions/{session_id}/events", status_code=201)
async def create_event(session_id: uuid.UUID, payload: EventCreate, x_driveaware_client: str | None = Header(default=None)):
    client_key = require_client_key(x_driveaware_client)
    db = require_pool()
    row = await db.fetchrow(
        "INSERT INTO driveaware_events (session_id, event_type, detail, severity, metrics) "
        "SELECT s.id, $3, $4, $5, $6::jsonb FROM driveaware_sessions AS s "
        "WHERE s.id = $1 AND s.client_key = $2 AND s.status = 'active' "
        "RETURNING id, session_id, event_type, detail, severity, observed_at, metrics",
        session_id,
        client_key,
        payload.event_type,
        payload.detail,
        payload.severity,
        json.dumps(payload.metrics),
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Active session not found")
    return dict(row)


@app.get("/api/sessions/{session_id}/events")
async def list_events(session_id: uuid.UUID, x_driveaware_client: str | None = Header(default=None), limit: int = 30):
    client_key = require_client_key(x_driveaware_client)
    db = require_pool()
    rows = await db.fetch(
        "SELECT e.id, e.session_id, e.event_type, e.detail, e.severity, e.observed_at, e.metrics "
        "FROM driveaware_events AS e JOIN driveaware_sessions AS s ON s.id = e.session_id "
        "WHERE s.id = $1 AND s.client_key = $2 ORDER BY e.observed_at DESC LIMIT $3",
        session_id,
        client_key,
        max(1, min(limit, 100)),
    )
    return [dict(row) for row in rows]


@app.patch("/api/sessions/{session_id}/end")
async def end_session(session_id: uuid.UUID, x_driveaware_client: str | None = Header(default=None)):
    client_key = require_client_key(x_driveaware_client)
    db = require_pool()
    row = await db.fetchrow(
        "UPDATE driveaware_sessions SET ended_at = now(), status = 'completed' "
        "WHERE id = $1 AND client_key = $2 AND status = 'active' RETURNING id, ended_at, status",
        session_id,
        client_key,
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Active session not found")
    return dict(row)
