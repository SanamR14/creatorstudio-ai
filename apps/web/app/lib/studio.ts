export type User = {id:string;name:string;email:string;role:string;balance:number|null;unlimited:boolean};
export type Project = {id:string;title:string;kind:string;prompt:string;updated_at:string};
export type Image = {id:string;projectId:string|null;prompt:string;previewUrl:string;style:string;aspectRatio:string;createdAt:string};
export type Ledger = {amount:number;reason:string;reference:string;created_at:string};
export type Job = {id:string;status:string;prompt:string;createdAt:string};
export const kinds=['image','post','thumbnail','video','story'];
export const tools=[{title:'Image Generator',icon:'✦',description:'Create images from text prompts.',href:'/tools/image'},{title:'Social Posts',icon:'▤',description:'Write content for social media.',href:''},{title:'Thumbnail Maker',icon:'▧',description:'Design engaging thumbnails.',href:''},{title:'Video Generator',icon:'▷',description:'Create short AI videos.',href:'/tools/video'},{title:'Story to Video',icon:'▣',description:'Bring stories to life.',href:'/stories'},{title:'My Gallery',icon:'▦',description:'Explore your generated images.',href:'/gallery'}];
export class ApiError extends Error {constructor(message:string,public status:number){super(message)}}
export async function request<T>(path:string,method='GET',body?:unknown):Promise<T>{const r=await fetch('/api'+path,{method,credentials:'same-origin',cache:'no-store',headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json().catch(()=>null);if(!r.ok)throw new ApiError(data?.error||data?.message||`Request failed (${r.status})`,r.status);return data as T;}
export const panel='rounded-2xl border border-white/10 bg-[#151824] p-5';
export const action='inline-block rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50';
export const field='w-full rounded-lg border border-white/15 bg-[#10131e] p-3 text-slate-100';
export const message=(e:unknown)=>e instanceof Error?e.message:'Something went wrong';
export async function download(id:string){const {url}=await request<{url:string}>(`/images/${id}/download`);const a=document.createElement('a');a.href=url;a.rel='noopener noreferrer';document.body.appendChild(a);a.click();a.remove();}
