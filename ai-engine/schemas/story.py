from typing import Literal
from pydantic import BaseModel, Field


class StoryRequest(BaseModel):
    story_mode: Literal["faithful", "framed", "creative"] = "creative"
    source_text: str = Field(default="", max_length=4000)
    source_reference: str = Field(default="", max_length=300)
    framing: str = Field(default="", max_length=500)


    topic: str = Field(
        min_length=3,
        max_length=3000
    )

    audience: Literal[
        "1-4", "5-9", "10-13", "general"
    ] = "5-9"

    genre: str = "Adventure"

    language: str = "English"

    visual_style: str = "Cinematic 3D animation"

    duration_seconds: int = Field(
        default=180,
        ge=8,
        le=900
    )

    scene_duration: int = Field(
        default=8,
        ge=4,
        le=15
    )

    narration_enabled: bool = True

    story_type: Literal[
        "fiction", "historical", "educational", "bible"
    ] = "fiction"


class Character(BaseModel):

    id: str
    name: str
    age: str
    role: str
    personality: str
    appearance: str
    skin_tone: str
    clothing: str
    voice: str
    reference_prompt: str


class Dialogue(BaseModel):

    character_id: str
    text: str
    emotion: str


class Scene(BaseModel):

    scene_number: int
    title: str
    duration_seconds: int = Field(gt=0)
    location: str
    characters: list[str]
    action: str
    camera: str
    lighting: str
    emotion: str

    dialogues: list[Dialogue] = Field(
        default_factory=list
    )

    narration: str = ""
    background_music: str = ""

    sound_effects: list[str] = Field(
        default_factory=list
    )

    visual_prompt: str
    transition: str


class PublishingMetadata(BaseModel):

    youtube_title: str
    description: str
    hashtags: list[str]
    thumbnail_prompt: str
    shorts_hooks: list[str]


class MasterStory(BaseModel):

    title: str
    synopsis: str
    opening_hook: str
    moral: str
    full_story: str
    audience: str
    language: str

    characters: list[Character]
    scenes: list[Scene]

    publishing: PublishingMetadata

    factual_review_required: bool = False
    original_story: str = ""
    source_text: str = ""
    source_reference: str = ""
    story_mode: str = "creative"