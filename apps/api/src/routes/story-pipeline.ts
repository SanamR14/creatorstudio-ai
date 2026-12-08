import {Router,type RequestHandler} from 'express';
import {z} from 'zod';
import {db} from '../db';
import {owned,enqueue,task} from '../services/story-pipeline';
import {getPreviewUrl} from '../services/storage.service';
export function storyPipelineRouter(auth:RequestHandler){const r=Router();r.use(auth);r.use((_q,s,n)=>{s.set('Cache-Control','private, no-store');n();});r.get('/:id',async(q,s)=>{const id=z.string().uuid().parse(q.params.id);await owned(s.locals.user.id,id);const jobs=await db.query('SELECT id,revision,kind,target,status,mock,cost,result,error,created_at FROM story_pipeline_jobs WHERE story_id=$1 ORDER BY created_at DESC LIMIT 300',[id]);const b=await db.query('SELECT committed FROM story_testing_budget WHERE id=1');s.json({committed:b.rows[0]?.committed,jobs:await Promise.all(jobs.rows.map(async j=>({...j,url:j.result?.key?await getPreviewUrl(j.result.key):null,subtitleUrl:j.result?.subtitleKey?await getPreviewUrl(j.result.subtitleKey):null})))});});r.post('/:id',async(q,s)=>{s.status(202).json(await enqueue(s.locals.user.id,z.string().uuid().parse(q.params.id),task.parse(q.body)));});return r;}
