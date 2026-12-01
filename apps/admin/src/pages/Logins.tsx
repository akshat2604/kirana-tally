import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, del, get, post } from '../api';

// Hosting basics: create shops, manage who can log in to each shop, and see the login codes
// that are waiting to be relayed to a member by hand (no SMS yet). Field names match the
// routes in apps/api/src/routes/admin.ts.

interface ShopRow {
  id: string;
  name: string;
}

interface MemberRow {
  phone: string;
  name?: string;
  role: string;
}

interface LoginCodeRow {
  phone: string;
  code: string;
  expiresAt: string;
  shops: string[];
}

/** The login-codes table refreshes this often while the page is open. */
const CODE_REFRESH_MS = 5000;

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Something went wrong. Try again.';
}

function clock(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });
}

export function Logins() {
  const [shops, setShops] = useState<ShopRow[] | null>(null);
  const [shopId, setShopId] = useState('');
  const [members, setMembers] = useState<MemberRow[] | null>(null);
  const [membersVersion, setMembersVersion] = useState(0);
  const [codes, setCodes] = useState<LoginCodeRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newShopName, setNewShopName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('PRIMARY_COUNTER');

  const loadShops = useCallback(async () => {
    try {
      const list = await get<ShopRow[]>('/api/admin/shops');
      setShops(list);
      setShopId((current) => current || list[0]?.id || '');
    } catch (err: unknown) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    void loadShops();
  }, [loadShops]);

  // Members of the picked shop; reloaded after an add or remove.
  useEffect(() => {
    if (!shopId) return;
    let alive = true;
    setMembers(null);
    get<MemberRow[]>(`/api/admin/shops/${encodeURIComponent(shopId)}/members`)
      .then((list) => {
        if (alive) setMembers(list);
      })
      .catch((err: unknown) => {
        if (alive) setError(errorText(err));
      });
    return () => {
      alive = false;
    };
  }, [shopId, membersVersion]);

  // Login codes: loaded now and every CODE_REFRESH_MS while the page is open.
  useEffect(() => {
    let alive = true;
    const load = () => {
      get<LoginCodeRow[]>('/api/admin/login-codes')
        .then((list) => {
          if (alive) setCodes(list);
        })
        .catch(() => {
          // A failed refresh keeps the last list; a 401 already sends the owner back to sign-in.
        });
    };
    load();
    const timer = setInterval(load, CODE_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  async function createShop(event: FormEvent) {
    event.preventDefault();
    const name = newShopName.trim();
    if (!name) return;
    setError(null);
    try {
      const shop = await post<ShopRow>('/api/admin/shops', { name });
      setNewShopName('');
      await loadShops();
      setShopId(shop.id);
    } catch (err: unknown) {
      setError(errorText(err));
    }
  }

  async function addMember(event: FormEvent) {
    event.preventDefault();
    if (!shopId || !phone.trim()) return;
    setError(null);
    try {
      await post(`/api/admin/shops/${encodeURIComponent(shopId)}/members`, { phone: phone.trim(), role });
      setPhone('');
      setMembersVersion((v) => v + 1);
    } catch (err: unknown) {
      setError(errorText(err));
    }
  }

  async function removeMember(memberPhone: string) {
    setError(null);
    try {
      await del(`/api/admin/shops/${encodeURIComponent(shopId)}/members/${encodeURIComponent(memberPhone)}`);
      setMembersVersion((v) => v + 1);
    } catch (err: unknown) {
      setError(errorText(err));
    }
  }

  return (
    <section>
      <h2>Logins</h2>
      {error ? <p role="alert" className="error">{error}</p> : null}

      <h3>Shops</h3>
      <div className="filters">
        <select aria-label="Shop" value={shopId} onChange={(e) => setShopId(e.target.value)}>
          {(shops ?? []).map((shop) => (
            <option key={shop.id} value={shop.id}>
              {shop.name}
            </option>
          ))}
        </select>
      </div>
      <form className="filters" onSubmit={createShop}>
        <input
          aria-label="New shop name"
          placeholder="New shop name"
          value={newShopName}
          onChange={(e) => setNewShopName(e.target.value)}
        />
        <button type="submit">Create shop</button>
      </form>

      <h3>Members</h3>
      {members === null && shopId ? <p className="muted">Loading…</p> : null}
      {members ? (
        <div className="table-wrap">
          <table aria-label="Members">
            <thead>
              <tr>
                <th>Phone</th>
                <th>Name</th>
                <th>Role</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.phone}>
                  <td>{m.phone}</td>
                  <td>{m.name ?? '—'}</td>
                  <td>{m.role}</td>
                  <td>
                    <button type="button" onClick={() => void removeMember(m.phone)}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <form className="filters" onSubmit={addMember}>
        <input
          aria-label="Phone"
          placeholder="Phone number"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="PRIMARY_COUNTER">PRIMARY_COUNTER</option>
          <option value="READ_ONLY_STAFF">READ_ONLY_STAFF</option>
        </select>
        <button type="submit">Add member</button>
      </form>

      <h3>Login codes</h3>
      <p className="muted">Codes that can still be used. Refreshes every 5 seconds.</p>
      {codes === null ? <p className="muted">Loading…</p> : null}
      {codes ? (
        codes.length > 0 ? (
          <div className="table-wrap">
            <table aria-label="Login codes">
              <thead>
                <tr>
                  <th>Phone</th>
                  <th>Code</th>
                  <th>Expires (IST)</th>
                  <th>Shops</th>
                </tr>
              </thead>
              <tbody>
                {codes.map((c) => (
                  <tr key={c.phone}>
                    <td>{c.phone}</td>
                    <td>{c.code}</td>
                    <td>{clock(c.expiresAt)}</td>
                    <td>{c.shops.length > 0 ? c.shops.join(', ') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No login codes are waiting.</p>
        )
      ) : null}
    </section>
  );
}
