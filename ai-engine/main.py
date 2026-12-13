import httpx

from fastapi import FastAPI

from config import (
    APP_NAME,
    APP_VERSION,
    OLLAMA_URL,
    TEXT_MODEL
)

from routes.story import router as story_router


app = FastAPI(
    title=APP_NAME,
    version=APP_VERSION
)

app.include_router(story_router)
from routes.storybook import router as book_router
app.include_router(book_router)


@app.get("/")
async def root():

    return {
        "message": "Welcome to CreatorStudio AI",
        "version": APP_VERSION
    }


@app.get("/health")
async def health():

    model_available = False

    try:

        async with httpx.AsyncClient(
            timeout=5
        ) as client:

            response = await client.get(
                f"{OLLAMA_URL}/api/tags"
            )

            response.raise_for_status()

            models = response.json().get("models", [])

            model_available = any(
                model.get("name") == TEXT_MODEL
                for model in models
            )

    except httpx.HTTPError:
        pass

    return {
        "status": "ok",
        "engine": APP_NAME,
        "version": APP_VERSION,
        "model": TEXT_MODEL,
        "model_available": model_available,
        "provider": "local"
    }