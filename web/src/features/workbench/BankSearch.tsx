import { Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { Institution } from "@/api/types";

const LISTED = 5;

/** The banks with `query` in their ID or name, in the order of the directory, an exact ID first. */
export function findBanks(participants: Institution[], query: string): Institution[] {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  const matches = participants.filter(
    ({ id, name }) => id.toLowerCase().includes(text) || name.toLowerCase().includes(text),
  );
  const isExact = ({ id }: Institution) => id.toLowerCase() === text;
  return [...matches.filter(isExact), ...matches.filter((bank) => !isExact(bank))];
}

function describeMatches(count: number): string {
  if (count === 0) return "No bank matches.";
  if (count === 1) return "1 bank matches.";
  return `${count} banks match${count > LISTED ? `, the first ${LISTED} are listed` : ""}.`;
}

interface BankSearchProps {
  participants: Institution[];
  onFind: (institutionId: string) => void;
}

export function BankSearch({ participants, onFind }: BankSearchProps) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const matches = useMemo(() => findBanks(participants, query), [participants, query]);

  return (
    <form
      role="search"
      aria-label="Banks in the graph"
      onSubmit={(event) => {
        event.preventDefault();
        if (matches.length > 0) onFind(matches[0].id);
      }}
      className="flex flex-wrap items-center gap-2 text-xs"
    >
      <label htmlFor={inputId} className="text-slate-600 dark:text-slate-400">
        Find a bank
      </label>
      <span className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
        <input
          id={inputId}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="ID or name"
          autoComplete="off"
          spellCheck={false}
          className="w-44 rounded-lg border border-slate-200 bg-white py-1.5 pl-7 pr-2 font-mono text-xs placeholder:text-slate-500 dark:border-slate-700 dark:bg-slate-950 dark:placeholder:text-slate-400"
        />
      </span>
      <span role="status" className="text-slate-600 dark:text-slate-400">
        {query.trim() && describeMatches(matches.length)}
      </span>
      {matches.slice(0, LISTED).map(({ id, name }) => (
        <button
          key={id}
          type="button"
          onClick={() => onFind(id)}
          className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
        >
          <span className="font-mono font-semibold">{id}</span>
          <span className="max-w-40 truncate">{name}</span>
        </button>
      ))}
    </form>
  );
}
