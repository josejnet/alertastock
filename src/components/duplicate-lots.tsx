"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { saveWorkspace } from "@/lib/workspace-client";

type Lot = {
  id: string;
  name: string;
  detail: string | null;
  quantity: number;
  unit: string;
  expiresAt: string;
  createdAt: string;
  packs: { id: string; name: string }[];
};
type Group = { kind: "copy" | "possible"; lots: Lot[] };
type Props = { onMerged: () => void; onNotice: (message: string) => void };

const dismissedKey = "alertastock-distinct-lots";
const groupKey = (group: Group) => group.lots.map((lot) => lot.id).sort().join("|");
const formatDate = (value: string) => new Date(value).toLocaleDateString("es-ES");

function readDismissed(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(dismissedKey) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function DuplicateLots({ onMerged, onNotice }: Props) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const result = await saveWorkspace<{ groups: Group[] }>({ action: "findDuplicates" });
    setFailed(!result.data);
    if (!result.data) return;
    const dismissed = readDismissed();
    setGroups(result.data.groups.filter((group) => !dismissed.includes(groupKey(group))));
  }, []);
  useEffect(() => { load(); }, [load]);

  function dismiss(group: Group) {
    localStorage.setItem(dismissedKey, JSON.stringify([...readDismissed(), groupKey(group)]));
    setGroups((current) => current?.filter((candidate) => candidate !== group) ?? null);
  }

  async function merge(keep: Lot, removeIds: string[]) {
    const count = removeIds.length;
    if (!window.confirm(`Se conservará el lote de ${keep.quantity} ${keep.unit} de ${keep.name} y se ${count === 1 ? "retirará 1 copia" : `retirarán ${count} copias`} del inventario. ¿Continuar?`)) return;
    const result = await saveWorkspace({ action: "mergeDuplicates", keepId: keep.id, removeIds });
    if (!result.data) {
      onNotice("No se pudo fusionar. Se ha vuelto a comprobar la lista");
    } else {
      onNotice(`${keep.name}: ${count === 1 ? "1 copia retirada" : `${count} copias retiradas`}`);
      onMerged();
    }
    await load();
  }

  return (
    <section className="mb-6 rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 p-5">
        <div>
          <h3 className="font-bold text-slate-900">Lotes duplicados</h3>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Un lote repetido aumenta los días de autonomía y reduce lo pendiente de comprar.
            Elige cuál conservar: sus packs se mantienen.
          </p>
        </div>
        <Copy className="shrink-0 text-emerald-600" size={22} />
      </div>
      {failed ? (
        <p className="p-5 text-sm text-slate-500">
          No se han podido buscar duplicados.{" "}
          <button type="button" onClick={load} className="font-bold text-emerald-700 underline">Reintentar</button>
        </p>
      ) : !groups ? (
        <p className="p-5 text-sm text-slate-500">Buscando duplicados...</p>
      ) : groups.length ? (
        <div className="divide-y divide-slate-100">
          {groups.map((group) => (
            <DuplicateGroupRow key={groupKey(group)} group={group} onMerge={merge} onDismiss={dismiss} />
          ))}
        </div>
      ) : (
        <p className="flex items-center gap-2 p-5 text-sm font-semibold text-slate-700">
          <Check className="text-emerald-600" size={18} /> No hay lotes duplicados.
        </p>
      )}
    </section>
  );
}

function DuplicateGroupRow({ group, onMerge, onDismiss }: {
  group: Group;
  onMerge: (keep: Lot, removeIds: string[]) => Promise<void>;
  onDismiss: (group: Group) => void;
}) {
  const certain = group.kind === "copy";
  const [keepId, setKeepId] = useState(group.lots[0].id);
  // Las coincidencias dudosas empiezan sin marcar: podrían ser dos compras iguales.
  const [marked, setMarked] = useState<string[]>(certain ? group.lots.map((lot) => lot.id) : []);
  const [saving, setSaving] = useState(false);
  const keep = group.lots.find((lot) => lot.id === keepId) ?? group.lots[0];
  const removeIds = marked.filter((id) => id !== keep.id);
  const differs = new Set(group.lots.map((lot) => lot.quantity)).size > 1;

  async function submit() {
    setSaving(true);
    await onMerge(keep, removeIds);
    setSaving(false);
  }

  return (
    <div className="p-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold text-slate-800">{keep.name}</p>
        <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${certain ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800"}`}>
          {certain ? "Copia confirmada" : "Posible duplicado"}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        {certain
          ? "La importación automática copió este lote."
          : "Coinciden alimento, detalle, cantidad y caducidad. Marca solo los que no existan de verdad."}
        {differs && " Las cantidades no coinciden: conserva el lote que refleje lo que te queda."}
      </p>
      <ul className="mt-3 space-y-2">
        {group.lots.map((lot) => (
          <li key={lot.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <label className="flex min-w-0 items-center gap-2">
              <input type="radio" name={`keep-${groupKey(group)}`} checked={lot.id === keep.id} onChange={() => setKeepId(lot.id)} />
              <span>
                <strong className="text-slate-800">{lot.quantity} {lot.unit}</strong>
                {lot.detail ? ` · ${lot.detail}` : ""} · caduca el {formatDate(`${lot.expiresAt}T00:00:00`)} · registrado el {formatDate(lot.createdAt)}
                {lot.packs.length ? ` · en ${lot.packs.map((pack) => pack.name).join(", ")}` : ""}
              </span>
            </label>
            {lot.id === keep.id ? (
              <span className="font-bold text-emerald-700">Se conserva</span>
            ) : (
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={marked.includes(lot.id)}
                  onChange={(event) => setMarked((current) => event.target.checked ? [...current, lot.id] : current.filter((id) => id !== lot.id))}
                />
                Retirar
              </label>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={submit} disabled={saving || !removeIds.length} className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
          {saving ? "Fusionando..." : "Fusionar en un lote"}
        </button>
        {!certain && (
          <button type="button" onClick={() => onDismiss(group)} disabled={saving} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600">
            Son compras distintas
          </button>
        )}
      </div>
    </div>
  );
}
