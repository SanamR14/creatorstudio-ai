import {storyPipelineRouter} from './routes/story-pipeline';
import {startStoryWorker} from './services/story-pipeline';
import {createStoryRouter} from './routes/story';
import 'dotenv/config';
import {createVideoRouter} from './routes/video';
import {startVideoWorker,stopVideoWorker} from './services/video-recovery.service';



import express, {
  Request,
  Response,
  NextFunction
} from 'express';

import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import {
  randomBytes,
  createHash
} from 'node:crypto';

import { z, ZodError } from 'zod';

import { db } from './db';
import { sendVerificationEmail } from './email';

import { createCreditRouter } from './routes/credits';
import { CreditError } from './services/credit.service';
import {
  createImageRouter
} from './routes/image';

import {
  startRecoveryWorker,
  stopRecoveryWorker
} from './services/recovery.service';

import masterStoryRoutes from "./routes/masterStory.routes";

// ========================================
// 1. APPLICATION CONFIGURATION
// ========================================

const app = express();

const secret = process.env.JWT_SECRET || '';

const origin =
  process.env.APP_ORIGIN || 'http://localhost:3000';

const prod =
  process.env.NODE_ENV === 'production';

const port = Number(process.env.PORT || 5001);


// Validate environment variables

if (
  secret.length < 32 ||
  secret.startsWith('replace_')
) {
  throw new Error('Set a random JWT_SECRET');
}

if (
  prod &&
  (
    !process.env.RESEND_API_KEY ||
    !process.env.EMAIL_FROM
  )
) {
  throw new Error(
    'RESEND_API_KEY and EMAIL_FROM are required in production'
  );
}


// ========================================
// 2. GLOBAL MIDDLEWARE
// ========================================

app.use(helmet());
app.use("/api/stories", express.json({limit:"2mb"}));
app.use("/api/master-stories", express.json({limit:"2mb"}));

app.use(
  express.json({
    limit: '100kb'
  })
);

app.use(cookieParser());



// Origin validation

app.use('/api', (req, res, next) => {

  const safeMethods = [
    'GET',
    'HEAD',
    'OPTIONS'
  ];

  if (
    !safeMethods.includes(req.method) &&
    req.get('origin') !== origin
  ) {
    res.status(403).json({
      error: 'Invalid origin'
    });

    return;
  }

  next();
});


// Rate limiting for authentication endpoints

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,

  message: {
    error: 'Too many requests. Please try again later.'
  }
});




// ========================================
// 3. VALIDATION AND HELPER FUNCTIONS
// ========================================

const hash = (value: string) =>
  createHash('sha256')
    .update(value)
    .digest('hex');


const email = z.string()
  .email()
  .max(254)
  .transform(value => value.toLowerCase());


const password = z.string()
  .min(10)
  .max(72)
  .refine(
    value => Buffer.byteLength(value) <= 72,
    'Password is too long'
  );


const uuid = z.string().uuid();


const cookie = {
  httpOnly: true,
  secure: prod,
  sameSite: 'lax' as const,
  path: '/'
};


// ========================================
// 4. EMAIL VERIFICATION SERVICE
// ========================================

async function sendVerification(
  address: string,
  token: string
) {

  const url = `${origin}/verify?token=${token}`;

  console.log('Verification function triggered');

  await sendVerificationEmail(
    address,
    url
  );
}


// ========================================
// 5. AUTHENTICATION MIDDLEWARE
// ========================================

async function auth(
  req: Request,
  res: Response,
  next: NextFunction
) {

  let id: string;

  try {

    const payload = jwt.verify(
      req.cookies.session || '',
      secret,
      {
        algorithms: ['HS256']
      }
    ) as jwt.JwtPayload;

    id = String(payload.sub);

  } catch {

    res.status(401).json({
      error: 'Please log in'
    });

    return;
  }


  const result = await db.query(
    `SELECT
       id,
       name,
       email,
       role,
       verified
     FROM users
     WHERE id = $1
     AND verified = true`,
    [id]
  );


  if (!result.rowCount) {

    res.status(401).json({
      error: 'Account unavailable'
    });

    return;
  }


  res.locals.user = result.rows[0];

  next();
}


// ========================================
// 6. HEALTH CHECK API
// ========================================

app.get('/api/health', async (_req, res) => {

  await db.query('SELECT 1');

  res.json({
    ok: true
  });
});


// ========================================
// 7. SUBSCRIPTION PLANS API
// ========================================

app.get('/api/plans', async (_req, res) => {

  const result = await db.query(
    `SELECT *
     FROM plans
     ORDER BY price_cents`
  );

  res.json(result.rows);
});


// ========================================
// 8. CREDIT MANAGEMENT ROUTES — PHASE 4
// ========================================

app.use(
  '/api/credits',
  createCreditRouter(auth)
);

// ========================================
// IMAGE GENERATION ROUTES — PHASE 5
// ========================================

app.use(
  '/api/images',
  createImageRouter(auth)
);
app.use('/api/videos',createVideoRouter(auth));
app.use('/api/story-pipeline',storyPipelineRouter(auth));
app.use('/api/stories',createStoryRouter(auth));
app.use('/api/master-stories', auth, masterStoryRoutes);
// ========================================
// 9. REGISTER USER
// ========================================

app.post(
  '/api/register',
  limiter,
  async (req, res) => {

    const input = z.object({

      name: z.string()
        .trim()
        .min(1)
        .max(100),

      email,

      password

    }).parse(req.body);


    const token = randomBytes(32)
      .toString('hex');


    const passwordHash = await bcrypt.hash(
      input.password,
      12
    );


    const result = await db.query(
      `INSERT INTO users (
         name,
         email,
         password_hash,
         verification_hash,
         verification_expires
       )
       VALUES (
         $1,
         $2,
         $3,
         $4,
         NOW() + INTERVAL '24 hours'
       )
       ON CONFLICT(email)
       DO NOTHING
       RETURNING id`,
      [
        input.name,
        input.email,
        passwordHash,
        hash(token)
      ]
    );


    if (result.rowCount) {

      await sendVerification(
        input.email,
        token
      );
    }


    res.json({
      message:
        'Check your email for verification. ' +
        'If already registered, log in or request a new link.'
    });
  }
);


// ========================================
// 10. RESEND VERIFICATION EMAIL
// ========================================

app.post(
  '/api/resend',
  limiter,
  async (req, res) => {

    const address = email.parse(
      req.body.email
    );


    const token = randomBytes(32)
      .toString('hex');


    const result = await db.query(
      `UPDATE users
       SET
         verification_hash = $2,
         verification_expires =
           NOW() + INTERVAL '24 hours'
       WHERE email = $1
       AND verified = false
       RETURNING id`,
      [
        address,
        hash(token)
      ]
    );


    if (result.rowCount) {

      await sendVerification(
        address,
        token
      );
    }


    res.json({
      message:
        'If eligible, a verification link has been sent.'
    });
  }
);


// ========================================
// 11. VERIFY EMAIL AND GRANT 100 CREDITS
// ========================================

app.post(
  '/api/verify',
  limiter,
  async (req, res) => {

    const token = z.string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(req.body.token);


    const client = await db.connect();

    try {

      await client.query('BEGIN');


      const result = await client.query(
        `UPDATE users
         SET
           verified = true,
           verification_hash = NULL,
           verification_expires = NULL
         WHERE verification_hash = $1
         AND verification_expires > NOW()
         AND verified = false
         RETURNING id`,
        [hash(token)]
      );


      if (!result.rowCount) {

        await client.query('ROLLBACK');

        res.status(400).json({
          error: 'Invalid or expired link'
        });

        return;
      }


      const userId = result.rows[0].id;


      // Grant 100 one-time welcome credits

      await client.query(
        `INSERT INTO wallets (
           user_id,
           balance
         )
         VALUES ($1, 100)`,
        [userId]
      );


      // Record the welcome credit transaction

      await client.query(
        `INSERT INTO credit_ledger (
           user_id,
           amount,
           reason,
           reference
         )
         VALUES ($1, 100, 'welcome', $2)`,
        [
          userId,
          `welcome:${userId}`
        ]
      );


      await client.query('COMMIT');


      res.json({
        message:
          'Verified. You can now log in.'
      });

    } catch (error) {

      await client.query('ROLLBACK');

      throw error;

    } finally {

      client.release();
    }
  }
);


// ========================================
// 12. LOGIN USER
// ========================================

app.post(
  '/api/login',
  limiter,
  async (req, res) => {

    const input = z.object({

      email,

      password: z.string()
        .max(72)

    }).parse(req.body);


    const result = await db.query(
      `SELECT *
       FROM users
       WHERE email = $1`,
      [input.email]
    );


    const user = result.rows[0];


    if (
      !user ||
      !await bcrypt.compare(
        input.password,
        user.password_hash
      ) ||
      !user.verified
    ) {

      res.status(401).json({
        error:
          'Invalid credentials or unverified email'
      });

      return;
    }


    const token = jwt.sign(
      {},
      secret,
      {
        subject: user.id,
        expiresIn: '1h',
        algorithm: 'HS256'
      }
    );


    res.cookie(
      'session',
      token,
      {
        ...cookie,
        maxAge: 60 * 60 * 1000
      }
    );


    res.json({
      ok: true
    });
  }
);


// ========================================
// 13. LOGOUT USER
// ========================================

app.post('/api/logout', (_req, res) => {

  res.clearCookie(
    'session',
    cookie
  );

  res.json({
    ok: true
  });
});


// ========================================
// 14. GET CURRENT USER PROFILE
// ========================================

app.get(
  '/api/me',
  auth,
  async (_req, res) => {

    const user = res.locals.user;


    const result = await db.query(
      `SELECT balance
       FROM wallets
       WHERE user_id = $1`,
      [user.id]
    );


    const unlimited =
      user.role === 'owner';


    res.json({

      ...user,

      balance: unlimited
        ? null
        : Number(
            result.rows[0]?.balance || 0
          ),

      unlimited
    });
  }
);


// ========================================
// 15. UPDATE USER PROFILE
// ========================================

app.patch(
  '/api/me',
  auth,
  async (req, res) => {

    const name = z.string()
      .trim()
      .min(1)
      .max(100)
      .parse(req.body.name);


    await db.query(
      `UPDATE users
       SET name = $1
       WHERE id = $2`,
      [
        name,
        res.locals.user.id
      ]
    );


    res.json({
      ok: true
    });
  }
);


// ========================================
// 16. PROJECT VALIDATION SCHEMA
// ========================================

const project = z.object({

  title: z.string()
    .trim()
    .min(1)
    .max(200),

  kind: z.enum([
    'image',
    'post',
    'thumbnail',
    'video',
    'story'
  ]),

  prompt: z.string()
    .max(10000)
});


// ========================================
// 17. GET ALL USER PROJECTS
// ========================================

app.get(
  '/api/projects',
  auth,
  async (_req, res) => {

    const result = await db.query(
      `SELECT *
       FROM projects
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 200`,
      [res.locals.user.id]
    );


    res.json(result.rows);
  }
);


// ========================================
// 18. CREATE PROJECT
// ========================================

app.post(
  '/api/projects',
  auth,
  async (req, res) => {

    const input = project.parse(
      req.body
    );


    const result = await db.query(
      `INSERT INTO projects (
         user_id,
         title,
         kind,
         prompt
       )
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [
        res.locals.user.id,
        input.title,
        input.kind,
        input.prompt
      ]
    );


    res.status(201).json(
      result.rows[0]
    );
  }
);


// ========================================
// 19. UPDATE PROJECT
// ========================================

app.patch(
  '/api/projects/:id',
  auth,
  async (req, res) => {

    const input = project.parse(
      req.body
    );

    const projectId = uuid.parse(
      req.params.id
    );


    const result = await db.query(
      `UPDATE projects
       SET
         title = $1,
         kind = $2,
         prompt = $3,
         updated_at = NOW()
       WHERE id = $4
       AND user_id = $5
       RETURNING *`,
      [
        input.title,
        input.kind,
        input.prompt,
        projectId,
        res.locals.user.id
      ]
    );


    if (!result.rowCount) {

      res.status(404).json({
        error: 'Not found'
      });

      return;
    }


    res.json(result.rows[0]);
  }
);


// ========================================
// 20. DELETE PROJECT
// ========================================

app.delete(
  '/api/projects/:id',
  auth,
  async (req, res) => {

    const projectId = uuid.parse(
      req.params.id
    );


    const result = await db.query(
      `DELETE FROM projects
       WHERE id = $1
       AND user_id = $2`,
      [
        projectId,
        res.locals.user.id
      ]
    );


    res.status(
      result.rowCount ? 200 : 404
    ).json({
      ok: Boolean(result.rowCount)
    });
  }
);


// ========================================
// 21. ADMIN DASHBOARD
// ========================================

app.get(
  '/api/admin',
  auth,
  async (_req, res) => {

    const user = res.locals.user;


    if (
      !['owner', 'admin'].includes(
        user.role
      )
    ) {

      res.status(403).json({
        error: 'Forbidden'
      });

      return;
    }


    const result = await db.query(
      `SELECT

         (
           SELECT COUNT(*)
           FROM users
         ) AS users,

         (
           SELECT COUNT(*)
           FROM users
           WHERE verified = true
         ) AS verified,

         (
           SELECT COUNT(*)
           FROM projects
         ) AS projects,

         (
           SELECT COALESCE(SUM(balance), 0)
           FROM wallets
         ) AS credits`
    );


    res.json(result.rows[0]);
  }
);


// ========================================
// 22. GLOBAL 404 HANDLER
// ========================================

app.use((_req, res) => {

  res.status(404).json({
    error: 'Not found'
  });
});


// ========================================
// 23. GLOBAL ERROR HANDLER
// ========================================

app.use((
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {

  // Phase 4 credit errors

  if (error instanceof CreditError) {

    res.status(error.status).json({
      error: error.message
    });

    return;
  }


  // Zod validation errors

  if (error instanceof ZodError) {

    res.status(400).json({
      error:
        error.issues[0]?.message ||
        'Invalid input'
    });

    return;
  }


  // Unexpected server errors

  console.error('API error:', error);


  res.status(500).json({
    error: 'Server error'
  });
});



// ========================================
// 24. SERVER STARTUP
// ========================================

async function startServer() {

  try {

    console.log(
      'Starting CreatorStudio API...'
    );

    console.log(
      'Environment:',
      process.env.NODE_ENV || 'development'
    );

    console.log(
      'Database configured:',
      Boolean(process.env.DATABASE_URL)
    );

    console.log(
      'Credit simulation enabled:',
      !prod &&
      process.env.ENABLE_CREDIT_SIMULATION === 'true'
    );

    console.log(
      'Image generation enabled:',
      process.env.ENABLE_IMAGE_GENERATION === 'true'
    );

    console.log(
      'Connecting to PostgreSQL...'
    );

    await db.query('SELECT 1');

    console.log(
      'Database connected successfully'
    );


    const server = app.listen(
      port,
      () => {

        console.log(
          `API ready on http://localhost:${port}`
        );

        console.log(
          `Health API: http://localhost:${port}/api/health`
        );

        console.log(
          `Credit API: http://localhost:${port}/api/credits/prices`
        );

        console.log(
          `Image API: http://localhost:${port}/api/images`
        );

        startRecoveryWorker();
        startStoryWorker();
        startVideoWorker();
      }
    );


    server.on('error', error => {

      console.error(
        'HTTP server error:',
        error
      );

      process.exit(1);
    });


    function shutdown() {

      stopRecoveryWorker();
      stopVideoWorker();

      server.close(() => {

        void db.end()
          .finally(() => process.exit(0));
      });

      // A pending job can be recovered
      // after its lease expires.

      setTimeout(
        () => process.exit(0),
        15000
      ).unref();
    }

    process.once('SIGTERM', shutdown);

    process.once('SIGINT', shutdown);

  } catch (error) {

    console.error(
      'Server startup failed:',
      error
    );

    process.exit(1);
  }
}

startServer();


