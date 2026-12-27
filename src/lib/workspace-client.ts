type SaveResult<T> =
  | { ok: true; data: T; note: "" }
  | { ok: true; data: null; note: string }
  | { ok: false; data: null; note: "" };

const offlineNote = " (sin conexión: guardado solo en este navegador)";

// `ok: false` significa que el servidor rechazó el cambio y la interfaz no debe
// aplicarlo. Sin conexión o sin base (503) se aplica en local, avisando.
export async function saveWorkspace<T = unknown>(
  body: { action: string } & Record<string, unknown>,
): Promise<SaveResult<T>> {
  const response = await fetch("/api/workspace", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!response || response.status === 503) return { ok: true, data: null, note: offlineNote };
  if (!response.ok) return { ok: false, data: null, note: "" };
  return { ok: true, data: (await response.json()) as T, note: "" };
}
