import { Mail, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import Button from '../components/common/Button.jsx';
import Card from '../components/common/Card.jsx';
import { selectAuthUser } from '../features/auth/authSelector.js';
import { normalizeApiError } from '../lib/apiHandler.js';
import { alertPreferences } from '../services/alertService.js';

function Preferences({ user }) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [reload, setReload] = useState(0);
  const request = useRef(null);
  const busy = useRef(false);

  function accept(data) {
    setSaved(data);
    setDraft(data.emailEnabled);
  }

  function fail(reason, fallback) {
    const { status, retryAfterSeconds } = normalizeApiError(reason);
    if (status !== 429) return setError(fallback);
    const seconds = retryAfterSeconds || 30;
    setError(`Too many requests. Try again in ${seconds} seconds.`);
    setWaiting(true);
    const timer = setTimeout(() => setWaiting(false), seconds * 1000);
    request.current.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    alertPreferences(user.id, signal).then((data) => {
      if (!signal.aborted) accept(data);
    }).catch((reason) => {
      if (!signal.aborted) fail(reason, 'Could not load your saved preference.');
    });
    return () => controller.abort();
  }, [user.id, reload]);

  const dirty = saved && draft !== saved.emailEnabled;
  async function save(event) {
    event.preventDefault();
    if (!dirty || busy.current || waiting) return;
    busy.current = true;
    const { signal } = request.current;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const data = await alertPreferences(user.id, signal, draft);
      if (signal.aborted) return;
      accept(data);
      setNotice('Preference saved.');
    } catch (reason) {
      if (signal.aborted) return;
      const { status } = normalizeApiError(reason);
      if (status && status < 500 && status !== 408 && status !== 409) {
        fail(reason, 'Could not save your preference. Please try again.');
      } else {
        // An interrupted write may have committed. Only a read can unlock another edit.
        setSaved(null);
        setNotice('Save unconfirmed. Checking your saved preference…');
        try {
          const data = await alertPreferences(user.id, signal);
          if (signal.aborted) return;
          accept(data);
          setNotice('Showing the latest saved preference.');
        } catch (failure) {
          if (!signal.aborted) {
            setNotice('');
            fail(failure, 'Save unconfirmed. Reload your preference before editing.');
          }
        }
      }
    } finally {
      busy.current = false;
      if (!signal.aborted) setSaving(false);
    }
  }

  return (
    <Card className="grid min-w-0 gap-5">
      <div className="flex items-center gap-3">
        <Mail aria-hidden="true" className="size-5" />
        <h2 className="text-lg font-semibold">Incident emails</h2>
      </div>
      <div className="grid gap-1 text-sm">
        <p className="text-secondary-foreground">Verified account email</p>
        <p className="font-medium wrap-anywhere">{user.email}</p>
      </div>
      {saved ? (
        <form onSubmit={save} className="grid gap-5">
          <label className="flex cursor-pointer items-start justify-between gap-4 border-t border-border pt-5">
            <span className="grid gap-1">
              <span className="font-medium">Email alerts</span>
              <span id="coverage" className="text-sm text-secondary-foreground">
                Get an email when any monitor detects downtime and when the site recovers.
              </span>
            </span>
            <input type="checkbox" role="switch" aria-label="Email alerts" aria-describedby="coverage"
              className="peer sr-only" checked={draft} disabled={saving || waiting}
              onChange={(event) => { setDraft(event.target.checked); setNotice(''); setError(''); }} />
            <span aria-hidden="true" className="flex h-6 w-11 shrink-0 rounded-full bg-secondary-foreground p-1 peer-checked:justify-end peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4">
              <span className="size-4 rounded-full bg-surface" />
            </span>
          </label>
          {!saved.deliveryConfigured && (
            <p className="flex items-start gap-2 rounded-md bg-warning-surface p-3 text-sm text-warning-foreground">
              <TriangleAlert aria-hidden="true" className="size-4 shrink-0 mt-0.5" />
              Email delivery is unavailable. You can save your preference now, but alerts will only be sent once delivery is configured.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!dirty || waiting} loading={saving} loadingText="Saving…">Save changes</Button>
            <span role="status" className="text-sm text-secondary-foreground">
              {notice || (dirty && !saving ? 'Unsaved changes' : '')}
            </span>
          </div>
        </form>
      ) : !error && <p role="status">{notice || 'Loading preferences…'}</p>}
      {error && <p role="alert" className="text-sm text-danger-foreground bg-danger rounded-md p-3">{error}</p>}
      {!saved && error && <Button className="w-fit" disabled={waiting} onClick={() => {
        setError('');
        setReload(reload + 1);
      }}>Reload preference</Button>}
    </Card>
  );
}

export default function Alerts() {
  const user = useSelector(selectAuthUser);
  return (
    <section className="grid min-w-0 max-w-3xl gap-5">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Alerts</h1>
      <Preferences key={user.id} user={user} />
    </section>
  );
}
