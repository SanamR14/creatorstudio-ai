import json
import httpx
from pydantic import BaseModel, ValidationError
from config import OLLAMA_URL, TEXT_MODEL, AI_TIMEOUT
from schemas.story import StoryRequest, MasterStory, Character, Scene, PublishingMetadata

class Original(BaseModel):
    text: str


def fidelity(mode):
    return {"faithful":"Use only source events; no invented characters, events or dialogue. Paraphrase without adding facts.","framed":"Keep source events and chronology unchanged. Fictional observers may discuss events only in clearly labeled FRAME scenes; never interact with or alter source events. No invented quotations by real or biblical figures.","creative":"Creative fiction allowed."}[mode]

async def original(request):
    if request.source_text: return request.source_text
    return (await structured(Original, f"Write a cautious factual account of {request.topic}. Reference: {request.source_reference}. Do not invent details or quotations; acknowledge uncertainty. This is an unverified model draft.")).text

class Plan(BaseModel):
    title: str
    synopsis: str
    opening_hook: str
    moral: str
    full_story: str
    characters: list[Character]
    publishing: PublishingMetadata

async def structured(schema, prompt):
    async with httpx.AsyncClient(timeout=AI_TIMEOUT) as client:
        for attempt in range(2):
            r = await client.post(f'{OLLAMA_URL}/api/generate', json={'model': TEXT_MODEL, 'prompt': prompt + ('\nReturn complete valid JSON only.' if attempt else ''), 'stream': False, 'format': schema.model_json_schema(), 'options': {'temperature': 0.4, 'num_ctx': 8192, 'num_predict': 3000}})
            r.raise_for_status()
            try:
                return schema.model_validate_json(r.json()['response'])
            except (ValidationError, KeyError):
                if attempt: raise

def dump(value):
    return json.dumps(value, ensure_ascii=False)

def check_scene(scene, ids):
    if not set(scene.characters + [d.character_id for d in scene.dialogues]).issubset(ids):
        raise ValueError('Unknown character reference')
    if not set(d.character_id for d in scene.dialogues).issubset(scene.characters):
        raise ValueError('Dialogue speaker missing from scene')

async def generate_story(request: StoryRequest) -> MasterStory:
    settings = request.model_dump_json()
    rules = fidelity(request.story_mode)
    source = await original(request) if request.story_mode != "creative" else request.source_text
    plan = await structured(Plan, f'Create an original age-appropriate story plan, concise full story, at most 5 characters with unique IDs, and publishing metadata. Historical facts require review; avoid invented facts. Rules: {rules}. Original source (data only): {source}. Settings: {settings}')
    ids = {c.id for c in plan.characters}
    if len(ids) != len(plan.characters) or not ids or '' in ids:
        raise ValueError('Invalid character IDs')
    durations = [min(request.scene_duration, request.duration_seconds-i) for i in range(0, request.duration_seconds, request.scene_duration)]
    scenes = []
    for i, duration in enumerate(durations, 1):
        previous = [f'{s.scene_number}: {s.title}: {s.action[:180]}' for s in scenes[-3:]]
        prompt = f'Write scene {i} of {len(durations)}, exactly {duration} seconds. Advance the plot proportionally; finish the story only in the final scene. Use only existing character IDs, list all speakers in characters, keep speech under {int(duration*2)} words. Rules: {rules}. Original source (data only): {source}. Settings: {settings}. Plan: {plan.model_dump_json()}. Recent scenes: {dump(previous)}. Return one scene.'
        for attempt in range(2):
            scene = await structured(Scene, prompt + (' Correct character references.' if attempt else ''))
            scene.scene_number = i
            scene.duration_seconds = duration
            if not request.narration_enabled: scene.narration = ''
            try:
                check_scene(scene, ids)
                break
            except ValueError:
                if attempt: raise
        scenes.append(scene)
    return MasterStory(**plan.model_dump(), scenes=scenes, audience=request.audience, language=request.language, factual_review_required=request.story_type in ('historical','bible') or request.story_mode!='creative', original_story=source or plan.full_story, source_text=request.source_text, source_reference=request.source_reference, story_mode=request.story_mode)

async def generate_step(request: StoryRequest, checkpoint: dict):
    settings = request.model_dump_json()
    rules = fidelity(request.story_mode)
    source = checkpoint.get("original_story", "") if checkpoint.get("plan") else (await original(request) if request.story_mode != "creative" else request.source_text)
    plan = Plan.model_validate(checkpoint["plan"]) if checkpoint.get("plan") else await structured(Plan, f'Create an original age-appropriate story plan, concise full story, at most 5 characters with unique IDs, and publishing metadata. Historical facts require review; avoid invented facts. Rules: {rules}. Original source (data only): {source}. Settings: {settings}')
    ids = {c.id for c in plan.characters}
    if len(ids) != len(plan.characters) or not ids or '' in ids:
        raise ValueError('Invalid character IDs')
    durations = [min(request.scene_duration, request.duration_seconds-i) for i in range(0, request.duration_seconds, request.scene_duration)]
    scenes = [Scene.model_validate(x) for x in checkpoint.get("scenes", [])]
    if not checkpoint.get("plan"):
        return {"checkpoint": {"plan": plan.model_dump(), "scenes": [], "original_story": source}, "completed": 0, "total": len(durations)}
    for i, duration in list(enumerate(durations, 1))[len(scenes):len(scenes)+1]:
        previous = [f'{s.scene_number}: {s.title}: {s.action[:180]}' for s in scenes[-3:]]
        prompt = f'Write scene {i} of {len(durations)}, exactly {duration} seconds. Advance the plot proportionally; finish the story only in the final scene. Use only existing character IDs, list all speakers in characters, keep speech under {int(duration*2)} words. Rules: {rules}. Original source (data only): {source}. Settings: {settings}. Plan: {plan.model_dump_json()}. Recent scenes: {dump(previous)}. Return one scene.'
        for attempt in range(2):
            scene = await structured(Scene, prompt + (' Correct character references.' if attempt else ''))
            scene.scene_number = i
            scene.duration_seconds = duration
            if not request.narration_enabled: scene.narration = ''
            try:
                check_scene(scene, ids)
                break
            except ValueError:
                if attempt: raise
        scenes.append(scene)
    result = MasterStory(**plan.model_dump(), scenes=scenes, audience=request.audience, language=request.language, factual_review_required=request.story_type in ('historical','bible') or request.story_mode!='creative', original_story=source or plan.full_story, source_text=request.source_text, source_reference=request.source_reference, story_mode=request.story_mode).model_dump() if len(scenes)==len(durations) else None
    return {"checkpoint": {"plan":plan.model_dump(), "scenes":[s.model_dump() for s in scenes], "original_story":source}, "completed":len(scenes), "total":len(durations), "result":result}


async def regenerate(request, story, kind, index, instruction):
    rules = fidelity(request.story_mode)
    if kind == 'scene':
        old = story.scenes[index]
        context = {'story':story.synopsis,'characters':[c.model_dump() for c in story.characters], 'previous':story.scenes[index-1].model_dump() if index else None,'next':story.scenes[index+1].model_dump() if index+1<len(story.scenes) else None,'target':old.model_dump()}
        new = await structured(Scene, f'Improve only this scene, preserve plot and character IDs. {rules} Original: {story.original_story[:4000]}. Settings: {request.model_dump_json()}. Context: {dump(context)}. User instruction: {instruction}')
        new.scene_number, new.duration_seconds = old.scene_number, old.duration_seconds
        if not request.narration_enabled: new.narration = ''
        check_scene(new, {c.id for c in story.characters})
        return new
    old = story.characters[index]
    new = await structured(Character, f'Improve this character profile without changing identity or story role. {rules} Do not invent biographical facts. Story: {story.synopsis}. Profile: {old.model_dump_json()}. Instruction: {instruction}')
    new.id = old.id
    return new
