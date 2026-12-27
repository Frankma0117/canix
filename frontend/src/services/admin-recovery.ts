// Administrator password recovery by e-mail (public endpoints, see backend admin-recovery.service.ts).
async function post<T>(path: string, body: unknown): Promise<{ data?: T; error?: string }> {
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { error: data.error ?? 'No se pudo completar la solicitud.' };
    return { data };
  } catch {
    return { error: 'No se pudo conectar con el servidor.' };
  }
}

export const adminRecoveryApi = {
  request: () => post<{ ok: boolean; message: string; maskedEmail?: string }>('/api/auth/admin-recovery/request', {}),
  verify: (code: string, phone: string) => post<{ ok: boolean; temporaryPassword: string }>('/api/auth/admin-recovery/verify', { code, phone }),
};
