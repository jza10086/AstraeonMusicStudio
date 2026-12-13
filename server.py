"""Astraeon Music Studio local service. Run one worker on loopback."""

import asyncio
import os
from pathlib import Path
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response, FileResponse
from starlette.routing import Route, Mount
from starlette.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware
import uvicorn

import audio
from score import ROOT, midi_import, uid
from studio import Command, Studio

PORT = 8731
font_name = audio.load_font()
app_state = Studio(Path(os.environ.get("ASTRAEON_DATA", ROOT / "data")))
render_slot = asyncio.Semaphore(2)


async def state(request):
    if request.query_params.get("revision") == app_state.revision:
        return JSONResponse(app_state.info())
    return JSONResponse(dict(**app_state.state(), presets=audio.presets, font=font_name))


async def command(request):
    c = Command.model_validate(await request.json())
    return JSONResponse(app_state.apply(c))


async def load_midi(request):
    data = await request.body()
    if len(data) > 16 * 1024 * 1024 or not data.startswith(b"MThd"):
        raise ValueError("请选择不超过 16 MB 的标准 MIDI")
    name = request.query_params["name"]
    project = midi_import(data, name, audio.presets)
    app_state.check(request.query_params["revision"])
    app_state.open(uid(), project)
    return JSONResponse(app_state.state())


async def preview(request):
    q = request.query_params
    app_state.check(q["revision"])
    p = app_state.doc
    start, end = int(q["start"]), int(q["end"])
    if audio.Clock(p).seconds(end) - audio.Clock(p).seconds(start) > 40:
        raise ValueError("预览片段过长")
    async with render_slot:

        def make():
            return audio.wav_bytes(audio.render(p, start, end, tail=q.get("tail") == "1"))

        return Response(await run_in_threadpool(make), media_type="audio/wav")


async def audition(request):
    q = request.query_params
    key = q["instrument"]
    m = int(q["pitch"])
    if key not in audio.presets or not 0 <= m <= 127:
        raise ValueError("无效的试听音色或音高")
    x = await run_in_threadpool(audio.sample, key, m, 93, 14500)
    if x.shape[1] == 1:
        x = x.repeat(2, axis=1)
    return Response(audio.wav_bytes(x.clip(-1, 1)), media_type="audio/wav")


async def export(request):
    q = await request.json()
    app_state.check(q["revision"])
    p, key = app_state.doc, app_state.key
    fmt = q["format"]
    start, end = q.get("start", 0), q.get("end", p.end)
    stem = q.get("stem")
    async with render_slot:
        data, stats = await run_in_threadpool(audio.export, p, fmt, start, end, stem)
        path = app_state.base / "projects" / key / "exports" / f"{uid()}.{fmt}"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return JSONResponse(dict(url=f"/api/file/{key}/{path.name}", path=str(path.resolve()), **stats))


async def file(request):
    name = request.path_params["name"]
    if (
        not name.endswith((".mid", ".wav", ".mp3"))
        or not name.split(".")[0].isalnum()
        or name.count(".") != 1
    ):
        raise ValueError("无效名称")
    path = app_state.path(request.path_params["key"]).parent / "exports" / name
    return FileResponse(path)


app = Starlette(
    routes=[
        Route("/api/state", state),
        Route("/api/command", command, methods=["POST"]),
        Route("/api/midi", load_midi, methods=["POST"]),
        Route("/api/preview", preview),
        Route("/api/audition", audition),
        Route("/api/export", export, methods=["POST"]),
        Route("/api/file/{key}/{name}", file),
        Mount("/", app=StaticFiles(directory=ROOT / "dist", html=True, check_dir=False)),
    ]
)


async def guard(request: Request, call_next):
    if request.method == "POST" and request.headers.get("origin") not in (
        None,
        f"http://{request.headers['host']}",
        "http://127.0.0.1:5173",
    ):
        return Response(status_code=403)
    try:
        response = await call_next(request)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response
    except (ValueError, KeyError, EOFError, IndexError, OSError, RuntimeError) as e:
        return JSONResponse({"error": str(e) or type(e).__name__}, status_code=400)


app.add_middleware(BaseHTTPMiddleware, dispatch=guard)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, access_log=False)
