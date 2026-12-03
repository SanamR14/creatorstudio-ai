
'use client';

import {
  useCallback,
  useEffect,
  useState
} from 'react';

import Link from 'next/link';
import { api } from '../client';

interface Wallet {
  balance: number | null;
  unlimited: boolean;
}

interface CreditPrice {
  tool: string;
  display_name: string;
  credits: number;
}

interface Transaction {
  amount: number;
  reason: string;
  reference: string;
}

interface GenerationJob {
  id: string;
  tool: string;
  quoted_credits: number;
  reserved_credits: number;
  charged_credits: number;
  owner_bypass: boolean;
  status: string;
  created_at: string;
}


// async function api<T>(
//   path: string,
//   options?: RequestInit
// ): Promise<T> {

//   const response = await fetch(path, {
//     ...options,
//     credentials: 'same-origin',
//     cache: 'no-store',

//     headers: {
//       'Content-Type': 'application/json',
//       ...options?.headers
//     }
//   });

//   const result = await response.json();

//   if (response.status === 401) {
//     window.location.href = '/login';
//     throw new Error('Please log in');
//   }

//   if (!response.ok) {
//     throw new Error(
//       result.error || 'Request failed'
//     );
//   }

//   return result as T;
// }


export default function CreditsPage() {

  const [wallet, setWallet] =
    useState<Wallet | null>(null);

  const [prices, setPrices] =
    useState<CreditPrice[]>([]);

  const [history, setHistory] =
    useState<Transaction[]>([]);

  const [jobs, setJobs] =
    useState<GenerationJob[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selectedTool, setSelectedTool] =
    useState('image');

  const simulationEnabled =
    process.env.NODE_ENV === 'development';

const loadData = useCallback(async () => {

  const [
    balance,
    pricing,
    transactions,
    generations
  ] = await Promise.all([

    api<Wallet>('/credits/balance'),

    api<CreditPrice[]>('/credits/prices'),

    api<Transaction[]>('/credits/history'),

    api<GenerationJob[]>('/credits/jobs')

  ]);

  setWallet(balance);
  setPrices(pricing);
  setHistory(transactions);
  setJobs(generations);

}, []);


  useEffect(() => {

    loadData()
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));

  }, [loadData]);


 
async function simulate(
  outcome: 'success' | 'failure'
) {

  setBusy(true);
  setError('');
  setMessage('');

  try {

    const result = await api<{
      message: string
    }>(

      '/credits/simulate',

      'POST',

      {
        tool: selectedTool,
        outcome,
        idempotencyKey: crypto.randomUUID()
      }
    );

    setMessage(result.message);

  } catch (error) {

    setError(
      error instanceof Error
        ? error.message
        : 'Something went wrong'
    );

  } finally {

    try {

      await loadData();

    } catch {

      setError('Unable to refresh credit data');
    }

    setBusy(false);
  }
}



  if (loading) {
    return (
      <main className="p-8">
        Loading credit dashboard...
      </main>
    );
  }


  const selectedPrice = prices.find(
    p => p.tool === selectedTool
  );

  const insufficientCredits =
    !wallet?.unlimited &&
    (wallet?.balance ?? 0) <
      (selectedPrice?.credits ?? 0);


  return (
    <main className="mx-auto max-w-6xl p-6 space-y-8">

      <header className="flex flex-wrap
        items-center justify-between gap-4">

        <div>
          <h1 className="text-3xl font-bold">
            Credit Management
          </h1>

          <p className="mt-2 text-gray-500">
            Manage your AI generation credits.
          </p>
        </div>

        <Link
          href="/dashboard"
          className="rounded-lg border px-4 py-2"
        >
          Back to Dashboard
        </Link>

      </header>


      {error && (
        <div role="alert"
          className="rounded-lg border
          border-red-300 p-4 text-red-600">

          {error}

        </div>
      )}


      {message && (
        <div role="status"
          className="rounded-lg border
          border-green-300 p-4 text-green-600">

          {message}

        </div>
      )}


      {/* Wallet overview */}

      <section className="rounded-2xl
        bg-indigo-600 p-8 text-white">

        <p className="text-indigo-100">
          Available Credits
        </p>

        <h2 className="mt-3 text-5xl font-bold">

          {wallet?.unlimited
            ? '∞ Unlimited'
            : wallet?.balance ?? 'Unavailable'}

        </h2>

        <p className="mt-3 text-indigo-100">

          {wallet?.unlimited
            ? 'Private owner account'
            : 'Credits available for AI generation'}

        </p>

      </section>


      {/* Tool pricing */}

      <section>

        <h2 className="mb-4 text-xl font-semibold">
          AI Tool Pricing
        </h2>

        <div className="grid gap-4
          sm:grid-cols-2 lg:grid-cols-4">

          {prices.map(price => (

            <div
              key={price.tool}
              className="rounded-xl border p-5"
            >

              <h3 className="font-semibold">
                {price.display_name}
              </h3>

              <p className="mt-4 text-2xl
                font-bold text-indigo-600">

                {price.credits}

              </p>

              <p className="text-sm text-gray-500">
                Credits per generation
              </p>

            </div>

          ))}

        </div>

      </section>


      {/* Development-only testing panel */}

      {simulationEnabled && (

        <section className="space-y-4
          rounded-xl border p-6">

          <h2 className="text-xl font-semibold">
            Credit Engine Testing
          </h2>

          <p className="text-sm text-gray-500">
            Simulate generation without using paid AI.
          </p>

          <select
            value={selectedTool}
            onChange={e => setSelectedTool(e.target.value)}
            className="w-full rounded-lg border
              bg-transparent p-3"
          >

            {prices.map(price => (

              <option
                key={price.tool}
                value={price.tool}
              >
                {price.display_name} -
                {' '}{price.credits} credits
              </option>

            ))}

          </select>

          {insufficientCredits && (
            <p className="text-red-600">
              Insufficient credits.
            </p>
          )}

          <div className="flex flex-wrap gap-3">

            <button
              disabled={busy || insufficientCredits}
              onClick={() => simulate('success')}
              className="rounded-lg bg-indigo-600
                px-5 py-3 text-white
                disabled:opacity-50"
            >
              {busy ? 'Processing...' : 'Simulate Success'}
            </button>

            <button
              disabled={busy || insufficientCredits}
              onClick={() => simulate('failure')}
              className="rounded-lg border
                px-5 py-3 disabled:opacity-50"
            >
              Simulate Failure
            </button>

          </div>

        </section>

      )}


      {/* Generation history */}

      <section className="space-y-4">

        <h2 className="text-xl font-semibold">
          Generation History
        </h2>

        <div className="overflow-x-auto
          rounded-xl border">

          <table className="w-full text-left text-sm">

            <thead className="border-b">
              <tr>
                <th className="p-4">Tool</th>
                <th className="p-4">Status</th>
                <th className="p-4">Credits</th>
                <th className="p-4">Date</th>
              </tr>
            </thead>

            <tbody>

              {jobs.map(job => (

                <tr key={job.id} className="border-b">

                  <td className="p-4">
                    {prices.find(
                      p => p.tool === job.tool
                    )?.display_name || job.tool}
                  </td>

                  <td className="p-4">
                    {job.status}
                  </td>

                  <td className="p-4">
                    {job.owner_bypass
                      ? 'Owner'
                      : job.charged_credits}
                  </td>

                  <td className="p-4">
                    {new Date(
                      job.created_at
                    ).toLocaleString()}
                  </td>

                </tr>

              ))}

              {!jobs.length && (
                <tr>
                  <td colSpan={4}
                    className="p-6 text-center text-gray-500">
                    No generation history yet.
                  </td>
                </tr>
              )}

            </tbody>

          </table>

        </div>

      </section>


      {/* Credit ledger */}

      <section className="space-y-4">

        <h2 className="text-xl font-semibold">
          Credit Transactions
        </h2>

        <div className="overflow-x-auto
          rounded-xl border">

          <table className="w-full text-left text-sm">

            <thead className="border-b">
              <tr>
                <th className="p-4">Transaction</th>
                <th className="p-4">Credits</th>
                <th className="p-4">Reference</th>
              </tr>
            </thead>

            <tbody>

              {history.map((transaction, index) => (

                <tr
                  key={`${transaction.reference}-${index}`}
                  className="border-b"
                >

                  <td className="p-4 capitalize">
                    {transaction.reason.replaceAll('_', ' ')}
                  </td>

                  <td className={
                    Number(transaction.amount) > 0
                      ? 'p-4 text-green-600'
                      : 'p-4 text-red-600'
                  }>

                    {Number(transaction.amount) > 0
                      ? '+'
                      : ''}

                    {transaction.amount}

                  </td>

                  <td className="p-4
                    break-all text-xs text-gray-500">

                    {transaction.reference}

                  </td>

                </tr>

              ))}

              {!history.length && (
                <tr>
                  <td colSpan={3}
                    className="p-6 text-center text-gray-500">
                    No credit transactions yet.
                  </td>
                </tr>
              )}

            </tbody>

          </table>

        </div>

      </section>

    </main>
  );
}
