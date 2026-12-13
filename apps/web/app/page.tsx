import Link from "next/link";
export default function Home() {
  return (
    <main className="p-10">
      <h1 className="text-4xl">CreatorStudio — Local AI</h1>
      <p>Master stories and storybooks.</p>
      <Link href="/login">Sign in</Link>
    </main>
  );
}
