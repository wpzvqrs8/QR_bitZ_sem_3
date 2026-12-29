"""QR-BitZ FastAPI entry point: routers, privacy headers, gzip, optional CORS, and static frontend."""

import os
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

import encode, relay

FRONTEND_DIR = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "frontend"))

app = FastAPI(title="QR-BitZ", lifespan=relay.lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)

origins = [o.strip() for o in os.environ.get("QRBITZ_ORIGINS", "").split(",") if o.strip()]
if origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )

@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Purge expired Cloud Transfers when waking up, and keep #fragment keys out of Referer headers."""
    if request.url.path.startswith("/api/"):
        try:
            relay.cleanup()
        except Exception:
            pass
    response = await call_next(request)
    response.headers["Referrer-Policy"] = "no-referrer"
    return response

@app.get("/health")
async def health():
    """Simple wake-up endpoint for sleeping hosts."""
    return {"ok": True}

app.include_router(encode.router)
app.include_router(relay.router)

if os.path.isdir(FRONTEND_DIR):
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
