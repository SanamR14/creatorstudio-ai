
import 'dotenv/config';
import { fal } from '@fal-ai/client';


// ========================================
// SUPPORTED IMAGE STYLES
// ========================================

export const IMAGE_STYLES = {
  none: '',
  photorealistic:
    'photorealistic, realistic textures, professional photography',
  cinematic:
    'cinematic composition, dramatic lighting, film still',
  anime:
    'anime illustration, expressive details, vibrant colors',
  watercolor:
    'watercolor painting, soft brush strokes, textured paper',
  digital_art:
    'high quality digital illustration, detailed concept art',
  render_3d:
    'professional 3D render, detailed materials, studio lighting',
  storybook:
    'hand-drawn storybook illustration, soft ink outlines, watercolor textures',
  minimalist:
    'minimalist composition, clean lines, simple color palette',
  fantasy:
    'fantasy illustration, magical atmosphere, intricate details',
  product:
    'professional product photography, clean background, commercial lighting'
} as const;

export type ImageStyle = keyof typeof IMAGE_STYLES;


// ========================================
// SUPPORTED ASPECT RATIOS
// ========================================

export const IMAGE_SIZES = {
  '1:1': {
    width: 1024,
    height: 1024
  },
  '16:9': {
    width: 1024,
    height: 576
  },
  '9:16': {
    width: 576,
    height: 1024
  },
  '4:3': {
    width: 1024,
    height: 768
  },
  '3:4': {
    width: 768,
    height: 1024
  }
} as const;

export type AspectRatio = keyof typeof IMAGE_SIZES;


// ========================================
// TYPES
// ========================================

export type ImageGenerationInput = {
  prompt: string;
  style: ImageStyle;
  aspectRatio: AspectRatio;
};

export type ProviderImage = {
  url: string;
  width: number;
  height: number;
  content_type?: string;
};

type FalImageResult = {
  images: ProviderImage[];
  has_nsfw_concepts?: boolean[];
  seed?: number;
  prompt?: string;
};


// ========================================
// PROVIDER CONFIGURATION
// ========================================

export const IMAGE_MODEL =
  'fal-ai/flux/schnell' as const;

function configureFal() {

  const key = process.env.FAL_KEY;

  if (!key) {
    throw new Error('FAL_KEY is missing');
  }

  fal.config({
    credentials: key
  });
}


// ========================================
// BUILD ENHANCED PROMPT
// ========================================

export function buildImagePrompt(
  prompt: string,
  style: ImageStyle
): string {

  const enhancement = IMAGE_STYLES[style];

  return enhancement
    ? `${prompt.trim()}, ${enhancement}`
    : prompt.trim();
}


// ========================================
// ESTIMATE PROVIDER COST
// ========================================

export function estimateImageCost(
  aspectRatio: AspectRatio
): number {

  const size = IMAGE_SIZES[aspectRatio];

  const megapixels =
    (size.width * size.height) / 1_000_000;

  // Conservative billing estimate.
  const billedMegapixels =
    Math.max(1, Math.ceil(megapixels));

  return billedMegapixels * 0.003;
}


// ========================================
// SUBMIT IMAGE GENERATION
// ========================================

export async function submitImageGeneration(
  input: ImageGenerationInput
) {

  configureFal();

  const result = await fal.queue.submit(
    IMAGE_MODEL,
    {
      input: {
        prompt: buildImagePrompt(
          input.prompt,
          input.style
        ),

        image_size:
          IMAGE_SIZES[input.aspectRatio],

        num_images: 1,

        num_inference_steps: 4,

        enable_safety_checker: true,

        output_format: 'jpeg'
      }
    }
  );

  return {
    requestId: result.request_id,
    model: IMAGE_MODEL,
    provider: 'fal.ai'
  };
}


// ========================================
// CHECK GENERATION STATUS
// ========================================

export async function getImageGenerationStatus(
  requestId: string
) {

  configureFal();

  return fal.queue.status(
    IMAGE_MODEL,
    {
      requestId,
      logs: false
    }
  );
}


// ========================================
// RETRIEVE GENERATED IMAGE
// ========================================

export async function getImageGenerationResult(
  requestId: string
) {

  configureFal();

  const result = await fal.queue.result(
    IMAGE_MODEL,
    {
      requestId
    }
  );

  const data = result.data as FalImageResult;

  if (data.has_nsfw_concepts?.some(Boolean)) {
    throw new Error(
      'Generated image failed safety checks'
    );
  }

  const image = data.images?.[0];

  if (!image?.url) {
    throw new Error(
      'Provider did not return an image'
    );
  }

  return {
    requestId,
    model: IMAGE_MODEL,
    image,
    seed: data.seed
  };
}
