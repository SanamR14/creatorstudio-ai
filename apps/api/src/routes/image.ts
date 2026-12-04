
import {
  Router,
  RequestHandler
} from 'express';

import { z } from 'zod';

import {
  IMAGE_STYLES,
  IMAGE_SIZES,
  ImageStyle,
  AspectRatio
} from '../providers/fal.provider';

import {
  createImageJob,
  getImageConfig,
  getImageJob,
  listImageJobs,
  listImages,
  getImage,
  downloadImage,
  assignImageToProject,
  removeImage
} from '../services/image.service';

const uuid = z.string().uuid();

const styleSchema = z.custom<ImageStyle>(
  value =>
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(
      IMAGE_STYLES,
      value
    ),
  'Invalid image style'
);

const aspectRatioSchema =
  z.custom<AspectRatio>(
    value =>
      typeof value === 'string' &&
      Object.prototype.hasOwnProperty.call(
        IMAGE_SIZES,
        value
      ),
    'Invalid aspect ratio'
  );

const generationSchema = z.object({

  prompt: z.string()
    .trim()
    .min(3)
    .max(2000),

  style: styleSchema,

  aspectRatio: aspectRatioSchema,

  idempotencyKey: uuid

});


export function createImageRouter(
  auth: RequestHandler
) {

  const router = Router();

  router.use(auth);

  router.use((_req, res, next) => {

    res.setHeader(
      'Cache-Control',
      'private, no-store'
    );

    next();
  });


  // ======================================
  // GET IMAGE CONFIGURATION
  // ======================================

  router.get('/config', async (_req, res) => {

    res.json(
      await getImageConfig()
    );
  });


  // ======================================
  // GENERATE IMAGE
  // ======================================

  router.post('/generate', async (req, res) => {

    const input = generationSchema.parse(
      req.body
    );

    const result = await createImageJob({

      userId: res.locals.user.id,

      ...input
    });

    res.status(202).json(result);
  });


  // ======================================
  // GET GENERATION HISTORY
  // ======================================

  router.get('/jobs', async (_req, res) => {

    res.json(
      await listImageJobs(
        res.locals.user.id
      )
    );
  });


  // ======================================
  // GET GENERATION STATUS
  // ======================================

  router.get('/jobs/:id', async (req, res) => {

    res.json(
      await getImageJob(
        res.locals.user.id,
        uuid.parse(req.params.id)
      )
    );
  });


  // ======================================
  // GET IMAGE GALLERY
  // ======================================

  router.get('/', async (_req, res) => {

    res.json(
      await listImages(
        res.locals.user.id
      )
    );
  });


  // ======================================
  // DOWNLOAD IMAGE
  // ======================================

  router.get(
    '/:id/download',
    async (req, res) => {

      res.json(
        await downloadImage(
          res.locals.user.id,
          uuid.parse(req.params.id)
        )
      );
    }
  );


  // ======================================
  // ASSIGN IMAGE TO PROJECT
  // ======================================

  router.patch(
    '/:id/project',
    async (req, res) => {

      const input = z.object({

        projectId: uuid.nullable()

      }).parse(req.body);

      res.json(
        await assignImageToProject(
          res.locals.user.id,
          uuid.parse(req.params.id),
          input.projectId
        )
      );
    }
  );


  // ======================================
  // GET IMAGE DETAILS
  // ======================================

  router.get('/:id', async (req, res) => {

    res.json(
      await getImage(
        res.locals.user.id,
        uuid.parse(req.params.id)
      )
    );
  });


  // ======================================
  // DELETE IMAGE
  // ======================================

  router.delete('/:id', async (req, res) => {

    res.json(
      await removeImage(
        res.locals.user.id,
        uuid.parse(req.params.id)
      )
    );
  });

  return router;
}
