import 'dotenv/config';
import { fal } from '@fal-ai/client';
import { quote } from './video-models';
import type { VideoInput } from './video-models';

function configure(): void {
  const key = process.env.FAL_KEY;

  if (!key) {
    throw new Error('Missing FAL_KEY');
  }

  fal.config({
    credentials: key
  });
}

// ========================================
// SUBMIT VIDEO
// ========================================

export async function submitVideo(
  v: VideoInput,
  imageUrl?: string,
  audioUrl?: string
) {
  configure();

  const endpoint = quote(v).endpoint;
  const prompt = v.prompt.trim();

  if (!prompt || prompt.length > 1500) {
    throw new Error(
      'Video prompt must contain 1–1500 characters'
    );
  }

  const duration: '5' | '10' =
    Number(v.duration) === 10 ? '10' : '5';

  const resolution = v.resolution as
    | '480p'
    | '720p'
    | '1080p';

  const commonInput = {
    prompt,
    resolution,
    duration,

    // Preserve the original user prompt.
    enable_prompt_expansion: false,

    enable_safety_checker: true,

    negative_prompt:
      'blurry, distorted, low quality, flickering, ' +
      'unwanted scene changes, visual artifacts',

    ...(audioUrl
      ? { audio_url: audioUrl }
      : {})
  };

  console.log('VIDEO PROVIDER REQUEST:', {
    endpoint,
    prompt,
    mode: v.mode,
    duration,
    resolution,
    aspectRatio: v.aspectRatio,
    promptExpansion: false,
    hasReferenceImage: Boolean(imageUrl),
    hasCustomAudio: Boolean(audioUrl)
  });

  if (v.mode === 'text') {
    return fal.queue.submit(endpoint, {
      input: {
        ...commonInput,
        aspect_ratio: v.aspectRatio as
          | '16:9'
          | '9:16'
          | '1:1'
      }
    });
  }

  if (!imageUrl) {
    throw new Error(
      'Reference image is required'
    );
  }

  return fal.queue.submit(endpoint, {
    input: {
      ...commonInput,
      image_url: imageUrl
    }
  });
}

// ========================================
// VIDEO STATUS
// ========================================

export async function videoStatus(
  endpoint: string,
  requestId: string
) {
  configure();

  return fal.queue.status(endpoint, {
    requestId,
    logs: false
  });
}

// ========================================
// VIDEO RESULT
// ========================================

type VideoProviderResult = {
  video?: {
    url?: string;
    content_type?: string;
    file_size?: number;
  };

  actual_prompt?: string;
  seed?: number;
  has_nsfw_concepts?: boolean[];
};

export async function videoResult(
  endpoint: string,
  requestId: string
): Promise<string> {
  configure();

  const result = await fal.queue.result(
    endpoint,
    { requestId }
  );

  const data =
    result.data as VideoProviderResult;

  console.log('VIDEO PROVIDER RESULT:', {
    endpoint,
    requestId,
    actualPrompt: data.actual_prompt,
    seed: data.seed,
    videoReceived: Boolean(data.video?.url)
  });

  if (
    data.has_nsfw_concepts?.some(Boolean) ||
    !data.video?.url
  ) {
    throw new Error('No safe video returned');
  }

  return data.video.url;
}