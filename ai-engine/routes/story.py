import httpx

from fastapi import APIRouter, HTTPException
from pydantic import ValidationError

from schemas.story import StoryRequest, MasterStory
from engines.text_engine import generate_story


router = APIRouter(
    prefix="/api/stories",
    tags=["Master Story Engine"]
)


@router.post(
    "/generate",
    response_model=MasterStory
)
async def create_story(request: StoryRequest):

    try:
        return await generate_story(request)

    except httpx.TimeoutException:

        raise HTTPException(
            status_code=504,
            detail="Local AI generation timed out."
        )

    except httpx.HTTPError:

        raise HTTPException(
            status_code=503,
            detail="Local AI model is unavailable."
        )

    except (ValueError, KeyError):

        raise HTTPException(
            status_code=502,
            detail="AI returned an invalid story. "
                   "Try a shorter story."
        )
from typing import Literal
from pydantic import BaseModel, Field
from engines.text_engine import regenerate

class RegenerateRequest(BaseModel):
    config: StoryRequest
    story: MasterStory
    kind: Literal['scene','character']
    index: int = Field(ge=0)
    instruction: str = Field(max_length=1000)

@router.post('/regenerate')
async def regenerate_item(request: RegenerateRequest):
    try:
        return await regenerate(request.config, request.story, request.kind, request.index, request.instruction)
    except IndexError:
        raise HTTPException(400, 'Invalid item index')
    except httpx.TimeoutException:
        raise HTTPException(504, 'Local AI timed out')
    except (ValueError, KeyError, httpx.HTTPError):
        raise HTTPException(502, 'AI could not generate a valid replacement')

from engines.text_engine import generate_step
class StepRequest(BaseModel):
    config: StoryRequest
    checkpoint: dict

@router.post('/step')
async def story_step(request: StepRequest):
    try:
        return await generate_step(request.config, request.checkpoint)
    except httpx.TimeoutException:
        raise HTTPException(504, 'Local AI timed out')
    except (ValueError, KeyError, httpx.HTTPError):
        raise HTTPException(502, 'AI step failed; retry from checkpoint')
