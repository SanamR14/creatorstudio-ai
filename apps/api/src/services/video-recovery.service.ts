import {processNextVideo} from './video.service';
let timer:ReturnType<typeof setInterval>|undefined;let running=false;
async function tick(){if(running)return;running=true;try{await processNextVideo();}catch{console.error('Video recovery cycle failed');}finally{running=false;}}
export function startVideoWorker(){if(timer)return;timer=setInterval(()=>void tick(),10000);void tick();}
export function stopVideoWorker(){if(timer)clearInterval(timer);timer=undefined;}
