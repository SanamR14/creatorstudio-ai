const AI_ENGINE_URL =
  process.env.AI_ENGINE_URL ||
  "http://127.0.0.1:8000";

const AI_ENGINE_TIMEOUT = Number(
  process.env.AI_ENGINE_TIMEOUT || 600000
);

export interface StoryGenerationRequest {
  topic: string;
  audience: "1-4" | "5-9" | "10-13" | "general";
  genre: string;
  language: string;
  visual_style: string;
  duration_seconds: number;
  scene_duration: number;
  narration_enabled: boolean;
  story_type: "fiction" | "historical" | "educational";
}

export class AIEngineError extends Error {
  constructor(
    message: string,
    public status: number = 503
  ) {
    super(message);
    this.name = "AIEngineError";
  }
}

export async function checkAIEngineHealth() {
  const response = await fetch(
    `${AI_ENGINE_URL}/health`,
    {
      signal: AbortSignal.timeout(5000),
    }
  );

  if (!response.ok) {
    throw new AIEngineError(
      "AI engine is unavailable."
    );
  }

  return response.json();
}

export async function generateMasterStory(
  payload: StoryGenerationRequest
) {
  return callStoryEngine("generate", payload);
}

export async function callStoryEngine(endpoint: "generate" | "regenerate" | "step", payload: unknown) {
  try {
    const response = await fetch(
      `${AI_ENGINE_URL}/api/stories/${endpoint}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(
          Number(process.env.AI_ENGINE_TIMEOUT || 3600000)
        ),
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new AIEngineError(
        typeof data.detail === "string"
          ? data.detail
          : "Story generation failed.",
        response.status
      );
    }

    return data;
  } catch (error) {
    if (error instanceof AIEngineError) {
      throw error;
    }

    if (
      error instanceof Error &&
      error.name === "TimeoutError"
    ) {
      throw new AIEngineError(
        "AI generation timed out.",
        504
      );
    }

    throw new AIEngineError(
      "Unable to connect to the local AI engine."
    );
  }
}