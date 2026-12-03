
'use client';

import {
  useCallback,
  useEffect,
  useState,
  FormEvent
} from 'react';

import { api } from '../client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';


// ========================================
// TYPES
// ========================================

type User = {
  name: string;
  email: string;
  role: string;
  balance: number | null;
  unlimited: boolean;
};

type Project = {
  id: string;
  title: string;
  kind: string;
  prompt: string;
};

type Wallet = {
  balance: number | null;
  unlimited: boolean;
};

type CreditPrice = {
  tool: string;
  display_name: string;
  credits: number;
};

type CreditTransaction = {
  amount: number;
  reason: string;
  reference: string;
};


// ========================================
// CONSTANTS
// ========================================

const blank = {
  title: '',
  kind: 'image',
  prompt: ''
};

const projectTools = [
  {
    value: 'image',
    label: 'AI Image Generator',
    icon: '🖼️'
  },
  {
    value: 'post',
    label: 'Social Media Post',
    icon: '📱'
  },
  {
    value: 'thumbnail',
    label: 'YouTube Thumbnail',
    icon: '🎨'
  },
  {
    value: 'video',
    label: 'Short Video',
    icon: '🎬'
  },
  {
    value: 'story',
    label: 'Story to Video',
    icon: '📖'
  }
];

const transactionLabels: Record<string, string> = {
  welcome: 'Welcome credits',
  generation_reserve: 'Generation reservation',
  generation_refund: 'Generation refund',
  subscription: 'Subscription credits',
  purchase: 'Credit purchase'
};


// ========================================
// DASHBOARD COMPONENT
// ========================================

export default function Dashboard() {

  const router = useRouter();

  // Existing dashboard states

  const [user, setUser] =
    useState<User | null>(null);

  const [projects, setProjects] =
    useState<Project[]>([]);

  const [draft, setDraft] =
    useState(blank);

  const [editing, setEditing] =
    useState('');

  const [msg, setMsg] =
    useState('');

  const [name, setName] =
    useState('');


  // Phase 4 credit management states

  const [wallet, setWallet] =
    useState<Wallet | null>(null);

  const [prices, setPrices] =
    useState<CreditPrice[]>([]);

  const [transactions, setTransactions] =
    useState<CreditTransaction[]>([]);

  const [creditError, setCreditError] =
    useState('');

  const [loading, setLoading] =
    useState(true);

  const [busy, setBusy] =
    useState(false);


  // ========================================
  // LOAD DASHBOARD DATA
  // ========================================

  const load = useCallback(async () => {

    const [userData, projectData] =
      await Promise.all([

        api<User>('/me'),

        api<Project[]>('/projects')

      ]);

    setUser(userData);

    setName(userData.name);

    setProjects(projectData);


    // Phase 4 API requests.
    // Keep existing dashboard functional even
    // if the credit API temporarily fails.

    try {

      const [
        walletData,
        pricingData,
        transactionData
      ] = await Promise.all([

        api<Wallet>('/credits/balance'),

        api<CreditPrice[]>('/credits/prices'),

        api<CreditTransaction[]>('/credits/history')

      ]);

      setWallet(walletData);

      setPrices(pricingData);

      setTransactions(transactionData);

      setCreditError('');

    } catch (error) {

      setWallet(null);

      setPrices([]);

      setTransactions([]);

      setCreditError(
        error instanceof Error
          ? error.message
          : 'Unable to load credit information'
      );
    }

  }, []);


  useEffect(() => {

    load()
      .catch(error => {

        setMsg(
          error instanceof Error
            ? error.message
            : 'Unable to load dashboard'
        );

      })
      .finally(() => setLoading(false));

  }, [load]);


  // ========================================
  // COMMON API ACTION HANDLER
  // ========================================

  async function run(
    fn: () => Promise<unknown>,
    successMessage = ''
  ) {

    if (busy) return;

    setBusy(true);

    setMsg('');

    try {

      await fn();

      await load();

      setMsg(successMessage);

    } catch (error) {

      setMsg(
        error instanceof Error
          ? error.message
          : 'Something went wrong'
      );

    } finally {

      setBusy(false);
    }
  }


  // ========================================
  // CREATE OR UPDATE PROJECT
  // ========================================

  async function save(e: FormEvent) {

    e.preventDefault();

    await run(async () => {

      await api(

        '/projects' +
          (editing ? '/' + editing : ''),

        editing ? 'PATCH' : 'POST',

        draft
      );

      setDraft(blank);

      setEditing('');

    }, editing
      ? 'Project updated successfully.'
      : 'Project created successfully.'
    );
  }


  // ========================================
  // EDIT PROJECT
  // ========================================

  function editProject(project: Project) {

    setEditing(project.id);

    setDraft({
      title: project.title,
      kind: project.kind,
      prompt: project.prompt
    });

    setMsg('');
  }


  // ========================================
  // CANCEL PROJECT EDIT
  // ========================================

  function cancelEdit() {

    setEditing('');

    setDraft(blank);

    setMsg('');
  }


  // ========================================
  // DELETE PROJECT
  // ========================================

  async function deleteProject(id: string) {

    if (!confirm('Delete this project?')) {
      return;
    }

    await run(async () => {

      await api(
        '/projects/' + id,
        'DELETE'
      );

      if (editing === id) {
        cancelEdit();
      }

    }, 'Project deleted successfully.');
  }


  // ========================================
  // LOGOUT
  // ========================================

  async function logout() {

    try {

      await api('/logout', 'POST');

      router.replace('/login');

      router.refresh();

    } catch (error) {

      setMsg(
        error instanceof Error
          ? error.message
          : 'Logout failed'
      );
    }
  }


  // ========================================
  // LOADING STATE
  // ========================================

  if (loading) {

    return (

      <div className="panel">

        <p>Loading your workspace...</p>

      </div>
    );
  }


  // ========================================
  // UNAUTHENTICATED STATE
  // ========================================

  if (!user) {

    return (

      <div className="panel">

        <p>{msg || 'Please log in.'}</p>

        <Link href="/login">
          Log in
        </Link>

      </div>
    );
  }


  // ========================================
  // CREDIT CALCULATIONS
  // ========================================

  const currentWallet = wallet ?? {
    balance: user.balance,
    unlimited: user.unlimited
  };

  const unlimited =
    currentWallet.unlimited;

  const availableCredits =
    currentWallet.balance ?? 0;

  const selectedPrice = prices.find(
    price => price.tool === draft.kind
  );

  const estimatedCost =
    selectedPrice?.credits ?? null;

  const insufficientCredits =
    !unlimited &&
    estimatedCost !== null &&
    availableCredits < estimatedCost;

  const remainingCredits =
    estimatedCost === null
      ? null
      : availableCredits - estimatedCost;


  // ========================================
  // DASHBOARD UI
  // ========================================

  return (

    <main className="space-y-6">


      {/* DASHBOARD HEADER */}

      <div className="flex flex-wrap
        items-center justify-between gap-4">

        <div>

          <h1>
            Welcome, {user.name}
          </h1>

          <p className="text-sm opacity-70">
            Manage your AI creative workspace.
          </p>

        </div>

        <div className="flex flex-wrap
          items-center gap-3">

          {['owner', 'admin'].includes(
            user.role
          ) && (

            <Link
              href="/admin"
              className="rounded-lg border
                border-white/10 px-4 py-2"
            >
              Admin dashboard
            </Link>

          )}

          <button onClick={logout}>

            Logout

          </button>

        </div>

      </div>


      {/* STATUS MESSAGE */}

      {msg && (

        <div
          role="status"
          className="panel"
        >
          {msg}
        </div>

      )}


      {/* CREDIT API ERROR */}

      {creditError && (

        <div
          role="alert"
          className="rounded-lg border
            border-amber-500/30
            bg-amber-500/10 p-4"
        >

          <p className="font-semibold">
            Credit information unavailable
          </p>

          <p className="text-sm opacity-80">
            {creditError}
          </p>

          <button
            type="button"
            disabled={busy}
            onClick={() => void run(
              async () => {}
            )}
          >
            Retry
          </button>

        </div>

      )}


      {/* ACCOUNT OVERVIEW */}

      <section className="grid gap-5
        sm:grid-cols-2 lg:grid-cols-3">


        {/* CREDIT BALANCE CARD */}

        <div className="panel space-y-3">

          <div className="flex
            items-center justify-between">

            <p className="text-sm opacity-70">
              Available Credits
            </p>

            <span className="text-2xl">
              🪙
            </span>

          </div>

          <div className="text-4xl font-bold">

            {unlimited
              ? '∞ Unlimited'
              : availableCredits}

          </div>

          <p className="text-sm opacity-70">

            {unlimited
              ? 'Private owner account'
              : 'Available for AI generation'}

          </p>

          <Link
            href="/credits"
            className="inline-flex rounded-lg
              bg-indigo-600 px-4 py-2
              text-white"
          >
            Manage Credits
          </Link>

        </div>


        {/* PROJECT COUNT CARD */}

        <div className="panel space-y-3">

          <div className="flex
            items-center justify-between">

            <p className="text-sm opacity-70">
              My Projects
            </p>

            <span className="text-2xl">
              📁
            </span>

          </div>

          <div className="text-4xl font-bold">
            {projects.length}
          </div>

          <p className="text-sm opacity-70">
            Projects loaded in your workspace
          </p>

          <a
            href="#project-form"
            className="inline-flex rounded-lg
              border border-white/10
              px-4 py-2"
          >
            New Project
          </a>

        </div>


        {/* ACCOUNT TYPE CARD */}

        <div className="panel space-y-3">

          <div className="flex
            items-center justify-between">

            <p className="text-sm opacity-70">
              Account Type
            </p>

            <span className="text-2xl">
              👤
            </span>

          </div>

          <div className="text-3xl
            font-bold capitalize">

            {user.role === 'owner'
              ? 'Owner'
              : user.role === 'admin'
                ? 'Admin'
                : 'User'}

          </div>

          <p className="text-sm opacity-70">

            {unlimited
              ? 'No internal credit restrictions'
              : 'Credit-based AI generation'}

          </p>

          <Link
            href="/pricing"
            className="inline-flex rounded-lg
              border border-white/10
              px-4 py-2"
          >
            View Plans
          </Link>

        </div>

      </section>


      {/* AI TOOL PRICING */}

      <section className="space-y-4">

        <div className="flex flex-wrap
          items-center justify-between gap-3">

          <div>

            <h2>AI Creative Tools</h2>

            <p className="text-sm opacity-70">
              Explore tools and generation costs.
            </p>

          </div>

          <Link href="/credits">

            View all credit prices →

          </Link>

        </div>


        <div className="grid gap-4
          sm:grid-cols-2 lg:grid-cols-4">

          {prices.map(price => {

            const tool = projectTools.find(
              item => item.value === price.tool
            );

            const canAfford =
              unlimited ||
              availableCredits >= price.credits;

            return (

              <div
                key={price.tool}
                className="panel space-y-3"
              >

                <div className="text-3xl">

                  {tool?.icon || '✨'}

                </div>

                <h3 className="font-semibold">

                  {price.display_name}

                </h3>

                <div className="text-xl font-bold">

                  {price.credits}

                  <span className="ml-1
                    text-sm font-normal opacity-70">

                    credits

                  </span>

                </div>

                <p className="text-xs opacity-60">

                  Per generation

                </p>

                {unlimited ? (

                  <p className="text-sm
                    text-green-500">

                    Owner access

                  </p>

                ) : (

                  <p className={
                    canAfford
                      ? 'text-sm text-green-500'
                      : 'text-sm text-amber-500'
                  }>

                    {canAfford
                      ? 'Sufficient credits'
                      : 'Insufficient credits'}

                  </p>

                )}


                {/* Only supported project types
                    can be selected as drafts. */}

                {tool && (

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {

                      setEditing('');

                      setDraft({
                        ...blank,
                        kind: price.tool
                      });

                      document
                        .getElementById('project-form')
                        ?.scrollIntoView({
                          behavior: 'smooth'
                        });
                    }}
                  >

                    Create Draft

                  </button>

                )}

                <p className="text-xs opacity-60">

                  AI generation coming soon

                </p>

              </div>

            );

          })}

        </div>

        {!prices.length && (

          <div className="panel">

            <p className="opacity-70">

              Tool pricing is currently unavailable.

            </p>

          </div>

        )}

      </section>


      {/* PROJECT WORKSPACE */}

      <div className="grid gap-5
        md:grid-cols-2">


        {/* CREATE OR EDIT PROJECT FORM */}

        <form
          id="project-form"
          className="panel space-y-4"
          onSubmit={save}
        >

          <h2>

            {editing
              ? 'Edit Project'
              : 'New Project'}

          </h2>


          <label>

            Title

            <input
              required
              maxLength={200}
              value={draft.title}
              placeholder="Enter project title"
              onChange={e =>
                setDraft({
                  ...draft,
                  title: e.target.value
                })
              }
            />

          </label>


          <label>

            AI Tool

            <select
              value={draft.kind}
              onChange={e =>
                setDraft({
                  ...draft,
                  kind: e.target.value
                })
              }
            >

              {projectTools.map(tool => (

                <option
                  key={tool.value}
                  value={tool.value}
                >

                  {tool.label}

                </option>

              ))}

            </select>

          </label>


          <label>

            Prompt

            <textarea
              rows={5}
              maxLength={10000}
              value={draft.prompt}
              placeholder="Describe what you want to create..."
              onChange={e =>
                setDraft({
                  ...draft,
                  prompt: e.target.value
                })
              }
            />

          </label>


          {/* PHASE 4 CREDIT COST PREVIEW */}

          <div className="space-y-3
            rounded-xl border
            border-white/10 p-4">

            <h3 className="font-semibold">

              Estimated Generation Cost

            </h3>

            <div className="flex
              justify-between gap-3">

              <span className="opacity-70">

                Required credits

              </span>

              <strong>

                {estimatedCost === null
                  ? 'Unavailable'
                  : `${estimatedCost} credits`}

              </strong>

            </div>


            <div className="flex
              justify-between gap-3">

              <span className="opacity-70">

                Available balance

              </span>

              <strong>

                {unlimited
                  ? 'Unlimited'
                  : `${availableCredits} credits`}

              </strong>

            </div>


            {unlimited ? (

              <p className="text-sm
                text-green-500">

                Owner account — no credits
                will be deducted.

              </p>

            ) : insufficientCredits ? (

              <div className="rounded-lg
                bg-amber-500/10 p-3">

                <p className="text-sm
                  text-amber-500">

                  You need an additional{' '}

                  {(estimatedCost ?? 0) -
                    availableCredits}

                  {' '}credits to generate
                  this content.

                </p>

                <Link
                  href="/pricing"
                  className="text-sm underline"
                >

                  View credit plans

                </Link>

              </div>

            ) : remainingCredits !== null ? (

              <div className="flex
                justify-between gap-3">

                <span className="opacity-70">

                  Balance after generation

                </span>

                <strong>

                  {remainingCredits} credits

                </strong>

              </div>

            ) : (

              <p className="text-sm opacity-70">

                Generation pricing is unavailable.

              </p>

            )}

            <p className="text-xs opacity-60">

              Saving a draft is free.
              Credits are only reserved when
              AI generation begins.

            </p>

          </div>


          <div className="flex
            flex-wrap gap-3">

            <button
              type="submit"
              disabled={busy}
            >

              {busy
                ? 'Saving...'
                : editing
                  ? 'Update Project'
                  : 'Save Draft'}

            </button>


            {editing && (

              <button
                type="button"
                disabled={busy}
                onClick={cancelEdit}
              >

                Cancel

              </button>

            )}

          </div>


          <p className="text-sm opacity-60">

            AI generation will be enabled
            in upcoming development phases.

          </p>

        </form>


        {/* EXISTING PROJECTS */}

        <div className="panel space-y-4">

          <div className="flex
            items-center justify-between">

            <h2>My Projects</h2>

            <span className="rounded-full
              border border-white/10
              px-3 py-1 text-sm">

              {projects.length}

            </span>

          </div>


          {!projects.length && (

            <div className="py-10 text-center">

              <div className="text-4xl">
                📂
              </div>

              <p className="mt-3 font-semibold">

                No projects yet

              </p>

              <p className="mt-2
                text-sm opacity-60">

                Create your first AI project
                using the form.

              </p>

            </div>

          )}


          {projects.map(project => {

            const price = prices.find(
              item => item.tool === project.kind
            );

            const tool = projectTools.find(
              item => item.value === project.kind
            );

            return (

              <div
                key={project.id}
                className="space-y-3 border-b
                  border-white/10 py-4"
              >

                <div className="flex
                  items-center gap-3">

                  <span className="text-2xl">

                    {tool?.icon || '✨'}

                  </span>

                  <div>

                    <strong>

                      {project.title}

                    </strong>

                    <p className="text-sm
                      opacity-70">

                      {tool?.label || project.kind}

                    </p>

                  </div>

                </div>


                <p className="break-words
                  text-sm opacity-80">

                  {project.prompt || 'No prompt added'}

                </p>


                <div className="flex flex-wrap
                  items-center gap-3 text-xs">

                  <span className="rounded-full
                    bg-indigo-500/10
                    px-3 py-1 text-indigo-400">

                    Draft

                  </span>

                  {price && (

                    <span className="opacity-70">

                      {price.credits} credits
                      per generation

                    </span>

                  )}

                </div>


                <div className="flex gap-2">

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      editProject(project)
                    }
                  >

                    Edit

                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void deleteProject(project.id)
                    }
                  >

                    Delete

                  </button>

                </div>

              </div>

            );

          })}

        </div>

      </div>


      {/* CREDIT TRANSACTIONS AND PROFILE */}

      <div className="grid gap-5
        md:grid-cols-2">


        {/* CREDIT TRANSACTION HISTORY */}

        <section className="panel space-y-4">

          <div className="flex flex-wrap
            items-center justify-between gap-3">

            <h2>Credit Activity</h2>

            <Link href="/credits">

              View All →

            </Link>

          </div>


          {!transactions.length && (

            <p className="py-6 text-center
              text-sm opacity-60">

              {creditError
                ? 'Credit history unavailable.'
                : 'No credit transactions yet.'}

            </p>

          )}


          {transactions.slice(0, 5).map(
            (transaction, index) => (

              <div
                key={`${transaction.reference}-${index}`}
                className="flex items-center
                  justify-between gap-4 border-b
                  border-white/10 py-3"
              >

                <div>

                  <p className="font-medium">

                    {transactionLabels[
                      transaction.reason
                    ] ||
                    transaction.reason.replaceAll(
                      '_',
                      ' '
                    )}

                  </p>

                  <p className="text-xs opacity-60">

                    Credit transaction

                  </p>

                </div>

                <strong className={
                  Number(transaction.amount) > 0
                    ? 'text-green-500'
                    : 'text-red-500'
                }>

                  {Number(transaction.amount) > 0
                    ? '+'
                    : ''}

                  {transaction.amount}

                </strong>

              </div>

            )
          )}


          <Link
            href="/credits"
            className="inline-flex rounded-lg
              border border-white/10 px-4 py-2"
          >

            Manage Credit Balance

          </Link>

        </section>


        {/* USER PROFILE */}

        <form
          className="panel space-y-4"
          onSubmit={e => {

            e.preventDefault();

            void run(

              () => api(
                '/me',
                'PATCH',
                { name }
              ),

              'Profile updated successfully.'
            );
          }}
        >

          <h2>Profile</h2>


          <div>

            <p className="text-sm opacity-60">

              Email address

            </p>

            <p className="break-all">

              {user.email}

            </p>

          </div>


          <div>

            <p className="text-sm opacity-60">

              Account role

            </p>

            <p className="capitalize">

              {user.role}

            </p>

          </div>


          <label>

            Name

            <input
              value={name}
              maxLength={100}
              onChange={e =>
                setName(e.target.value)
              }
              required
            />

          </label>


          <button
            type="submit"
            disabled={busy}
          >

            Update Profile

          </button>

        </form>

      </div>

    </main>
  );
}
