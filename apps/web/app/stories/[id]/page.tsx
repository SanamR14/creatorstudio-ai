import StoryEditor from '../story-editor';
export default async function StoryPage({params}:{params:Promise<{id:string}>}){const {id}=await params;return <StoryEditor id={id}/>;}
