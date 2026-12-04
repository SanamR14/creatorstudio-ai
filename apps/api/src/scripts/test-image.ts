
import 'dotenv/config';
import { fal } from '@fal-ai/client';

async function testImageGeneration() {

  const apiKey = process.env.FAL_KEY;

  if (!apiKey) {
    throw new Error('FAL_KEY is missing');
  }

  fal.config({
    credentials: apiKey
  });

  console.log('Starting AI image generation...');

  const startTime = Date.now();

  const result = await fal.subscribe(
    'fal-ai/flux/schnell',
    {
      input: {
        prompt:
          'A beautiful peaceful mountain landscape, ' +
          'golden sunrise, flowing river, cinematic ' +
          'photography, highly detailed',

        image_size: {
          width: 768,
          height: 768
        },

        num_images: 1,

        num_inference_steps: 4,

        enable_safety_checker: true,

        output_format: 'jpeg'
      },

      logs: true,

      onQueueUpdate: (update) => {

        console.log(
          'Generation status:',
          update.status
        );
      }
    }
  );

  const image = result.data.images?.[0];

  if (
    !image?.url ||
    result.data.has_nsfw_concepts?.some(Boolean)
  ) {
    throw new Error('No usable image returned');
  }

  console.log('\nImage generated successfully!');

  console.log(
    'Request ID:',
    result.requestId
  );

  console.log(
    'Image URL:',
    image.url
  );

  console.log(
    'Width:',
    image.width
  );

  console.log(
    'Height:',
    image.height
  );

  console.log(
    'Time taken:',
    (Date.now() - startTime) / 1000,
    'seconds'
  );

  console.log(
    'Estimated provider cost: $0.003'
  );
}

testImageGeneration().catch(error => {

  console.error(
    'Image generation failed:',
    error
  );

  process.exitCode = 1;
});
