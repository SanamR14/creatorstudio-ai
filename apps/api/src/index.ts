import 'dotenv/config';import express,{Request,Response,NextFunction} from 'express';import helmet from 'helmet';import cookieParser from 'cookie-parser';import rateLimit from 'express-rate-limit';import bcrypt from 'bcryptjs';import jwt from 'jsonwebtoken';import {randomBytes,createHash} from 'node:crypto';import {z,ZodError} from 'zod';import {db} from './db';
import { sendVerificationEmail } from "./email";
const app = express();

const secret = process.env.JWT_SECRET || '';
const origin = process.env.APP_ORIGIN || 'http://localhost:3000';
const prod = process.env.NODE_ENV === 'production';

if (secret.length < 32 || secret.startsWith('replace_')) {
  throw new Error('Set a random JWT_SECRET');
}

if (
  prod &&
  (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM)
) {
  throw new Error(
    'RESEND_API_KEY and EMAIL_FROM required in production'
  );
}
app.use(helmet(),express.json({limit:'100kb'}),cookieParser());app.use('/api',(req,res,next)=>{if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.get('origin')!==origin){res.status(403).json({error:'Invalid origin'});return}next()});
const limiter=rateLimit({windowMs:15*60*1000,limit:20});const hash=(s:string)=>createHash('sha256').update(s).digest('hex');const email=z.string().email().max(254).transform(s=>s.toLowerCase());const password=z.string().min(10).max(72).refine(s=>Buffer.byteLength(s)<=72);const cookie={httpOnly:true,secure:prod,sameSite:'lax' as const,path:'/'};

async function sendVerification(
  address: string,
  token: string
): Promise<void> {

  console.log("Verification function triggered");

  const url = `${origin}/verify?token=${token}`;

  await sendVerificationEmail(address, url);
}
async function auth(req:Request,res:Response,next:NextFunction){let id:string;try{const p=jwt.verify(req.cookies.session||'',secret,{algorithms:['HS256']}) as jwt.JwtPayload;id=String(p.sub)}catch{res.status(401).json({error:'Please log in'});return}const q=await db.query('SELECT id,name,email,role,verified FROM users WHERE id=$1 AND verified=true',[id]);if(!q.rowCount){res.status(401).json({error:'Account unavailable'});return}res.locals.user=q.rows[0];next()}
app.get('/api/health',async(_q,s)=>{await db.query('SELECT 1');s.json({ok:true})});app.get('/api/plans',async(_q,s)=>s.json((await db.query('SELECT * FROM plans ORDER BY price_cents')).rows));
app.post('/api/register',limiter,async(q,s)=>{const v=z.object({name:z.string().trim().min(1).max(100),email,password}).parse(q.body);const token=randomBytes(32).toString('hex');const p=await bcrypt.hash(v.password,12);const result=await db.query("INSERT INTO users(name,email,password_hash,verification_hash,verification_expires) VALUES($1,$2,$3,$4,now()+interval '24 hours') ON CONFLICT(email) DO NOTHING RETURNING id",[v.name,v.email,p,hash(token)]);if(result.rowCount)await sendVerification(v.email,token);s.json({message:'Check your email for verification. If already registered, log in or request a new link.'})});
app.post('/api/resend',limiter,async(q,s)=>{const address=email.parse(q.body.email);const token=randomBytes(32).toString('hex');const r=await db.query("UPDATE users SET verification_hash=$2,verification_expires=now()+interval '24 hours' WHERE email=$1 AND verified=false RETURNING id",[address,hash(token)]);if(r.rowCount)await sendVerification(address,token);s.json({message:'If eligible, a verification link has been sent.'})});
app.post('/api/verify',limiter,async(q,s)=>{const token=z.string().regex(/^[a-f0-9]{64}$/).parse(q.body.token);const c=await db.connect();try{await c.query('BEGIN');const r=await c.query('UPDATE users SET verified=true,verification_hash=NULL,verification_expires=NULL WHERE verification_hash=$1 AND verification_expires>now() AND verified=false RETURNING id',[hash(token)]);if(!r.rowCount){await c.query('ROLLBACK');s.status(400).json({error:'Invalid or expired link'});return}const id=r.rows[0].id;await c.query('INSERT INTO wallets VALUES($1,100)',[id]);await c.query("INSERT INTO credit_ledger(user_id,amount,reason,reference) VALUES($1,100,'welcome',$2)",[id,'welcome:'+id]);await c.query('COMMIT');s.json({message:'Verified. You can now log in.'})}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}});
app.post('/api/login',limiter,async(q,s)=>{const v=z.object({email,password:z.string().max(72)}).parse(q.body);const r=await db.query('SELECT * FROM users WHERE email=$1',[v.email]);const u=r.rows[0];if(!u||!await bcrypt.compare(v.password,u.password_hash)||!u.verified){s.status(401).json({error:'Invalid credentials or unverified email'});return}s.cookie('session',jwt.sign({},secret,{subject:u.id,expiresIn:'1h',algorithm:'HS256'}),{...cookie,maxAge:3600000});s.json({ok:true})});app.post('/api/logout',(_q,s)=>{s.clearCookie('session',cookie);s.json({ok:true})});
app.get('/api/me',auth,async(_q,s)=>{const u=s.locals.user;const r=await db.query('SELECT balance FROM wallets WHERE user_id=$1',[u.id]);s.json({...u,balance:u.role==='owner'?null:r.rows[0]?.balance||0,unlimited:u.role==='owner'})});app.patch('/api/me',auth,async(q,s)=>{const name=z.string().trim().min(1).max(100).parse(q.body.name);await db.query('UPDATE users SET name=$1 WHERE id=$2',[name,s.locals.user.id]);s.json({ok:true})});
const project=z.object({title:z.string().trim().min(1).max(200),kind:z.enum(['image','post','thumbnail','video','story']),prompt:z.string().max(10000)});const uuid=z.string().uuid();app.get('/api/projects',auth,async(_q,s)=>s.json((await db.query('SELECT * FROM projects WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 200',[s.locals.user.id])).rows));app.post('/api/projects',auth,async(q,s)=>{const v=project.parse(q.body);s.status(201).json((await db.query('INSERT INTO projects(user_id,title,kind,prompt) VALUES($1,$2,$3,$4) RETURNING *',[s.locals.user.id,v.title,v.kind,v.prompt])).rows[0])});app.patch('/api/projects/:id',auth,async(q,s)=>{const v=project.parse(q.body);const r=await db.query('UPDATE projects SET title=$1,kind=$2,prompt=$3,updated_at=now() WHERE id=$4 AND user_id=$5 RETURNING *',[v.title,v.kind,v.prompt,uuid.parse(q.params.id),s.locals.user.id]);s.status(r.rowCount?200:404).json(r.rows[0]||{error:'Not found'})});app.delete('/api/projects/:id',auth,async(q,s)=>{const r=await db.query('DELETE FROM projects WHERE id=$1 AND user_id=$2',[uuid.parse(q.params.id),s.locals.user.id]);s.status(r.rowCount?200:404).json({ok:!!r.rowCount})});
app.get('/api/admin',auth,async(_q,s)=>{if(!['owner','admin'].includes(s.locals.user.role)){s.status(403).json({error:'Forbidden'});return}const r=await db.query('SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM users WHERE verified) verified,(SELECT count(*) FROM projects) projects,(SELECT coalesce(sum(balance),0) FROM wallets) credits');s.json(r.rows[0])});app.use((_q,s)=>{s.status(404).json({error:'Not found'})});app.use((e:unknown,_q:Request,s:Response,_n:NextFunction)=>{if(e instanceof ZodError){s.status(400).json({error:e.issues[0]?.message||'Invalid input'});return}console.error(e);s.status(500).json({error:'Server error'})});db.query('SELECT 1').then(()=>app.listen(Number(process.env.PORT||5001),()=>console.log('API ready'))).catch(e=>{console.error(e);process.exit(1)});
