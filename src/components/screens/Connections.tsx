import { AnimatePresence, motion } from 'motion/react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useCourierStore } from '../../state/courier-store';
import { Button, OnlineDot, Stamp } from '../ui';
import { Group, Page } from './Page';

function PersonRow({ name, detail, children }: { name: string; detail: ReactNode; children?: ReactNode }) {
  return (
    <motion.div
      layout="position"
      exit={{ opacity: 0, x: 24 }}
      transition={{ duration: 0.2 }}
      className="flex items-center gap-3 py-3"
    >
      <Stamp name={name} size={36} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{name}</p>
        <p className="flex items-center gap-1.5 text-[13px] text-ink-2">{detail}</p>
      </div>
      {children}
    </motion.div>
  );
}

export function ConnectionsScreen() {
  const store = useCourierStore();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const query = store.usernameQuery.trim();

  const onFind = async (event: FormEvent) => {
    event.preventDefault();
    setSentTo(null);
    setActionError(null);
    await store.runLookup();
  };

  const onSendRequest = async () => {
    if (!store.foundUser) return;
    const error = await store.sendConnectionRequest(store.foundUser.username);
    setActionError(error);
    if (!error) setSentTo(store.foundUser.username);
  };

  const act = async (action: () => Promise<string | null | void>) => {
    setActionError(null);
    const error = await action();
    if (error) setActionError(error);
  };

  const result = (() => {
    if (!query) return null;
    switch (store.lookupState) {
      case 'searching':
        return 'Looking…';
      case 'found':
        return store.foundUser ? `Found exact match: ${store.foundUser.username}` : null;
      case 'notfound':
        return 'Nobody has that exact username. Check the spelling with them.';
      case 'error':
        return store.lookupError ?? 'The lookup failed. Try again.';
      default:
        return null;
    }
  })();

  return (
    <Page title="Connections">
      <section>
        <h2 className="text-[15px] font-semibold">Find by exact username</h2>
        <p className="mt-0.5 text-ink-2">There is no public directory, so ask them for it.</p>
        <form className="mt-3 flex max-w-md gap-2" onSubmit={(event) => void onFind(event)}>
          <input
            value={store.usernameQuery}
            onChange={(event) => store.setUsernameQuery(event.target.value)}
            placeholder="maya.chen"
            aria-label="Username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-10 min-w-0 flex-1 rounded-[10px] bg-raised px-3 shadow-[inset_0_0_0_1px_var(--line)] placeholder:text-ink-2/70"
          />
          <Button type="submit" disabled={!query}>
            Find
          </Button>
        </form>
        <div aria-live="polite">
          {result && !sentTo && (
            <div className="mt-3 flex max-w-md items-center gap-3">
              {store.lookupState === 'found' && store.foundUser && (
                <Stamp name={store.foundUser.username} size={32} />
              )}
              <p className="flex-1">{result}</p>
              {store.lookupState === 'found' && store.foundUser && (
                <Button small kind="primary" onClick={() => void onSendRequest()}>
                  Send request
                </Button>
              )}
            </div>
          )}
          {sentTo && <p className="mt-3 font-medium text-ok">Request sent to {sentTo}</p>}
        </div>
        {actionError && (
          <p role="alert" className="mt-3 text-red">
            {actionError}
          </p>
        )}
      </section>

      <div className="mt-8">
        {store.pendingRequests.length > 0 && (
          <Group title="Requests">
            <AnimatePresence initial={false}>
              {store.pendingRequests.map((request) => (
                <PersonRow
                  key={request.id}
                  name={request.peerUsername}
                  detail={request.direction === 'incoming' ? 'Wants to connect' : 'Has not answered yet'}
                >
                  {request.direction === 'incoming' && (
                    <>
                      <Button
                        small
                        kind="quiet"
                        onClick={() => void act(() => store.respondToConnection(request.id, false))}
                      >
                        Decline
                      </Button>
                      <Button
                        small
                        kind="primary"
                        onClick={() => void act(() => store.respondToConnection(request.id, true))}
                      >
                        Accept
                      </Button>
                    </>
                  )}
                </PersonRow>
              ))}
            </AnimatePresence>
          </Group>
        )}

        <Group title="Your people">
          {store.connections.length === 0 && <p className="py-4 text-ink-2">Nobody yet. Find someone above.</p>}
          <AnimatePresence initial={false}>
            {store.connections.map((person) => (
              <PersonRow
                key={person.id}
                name={person.username}
                detail={
                  <>
                    <OnlineDot online={person.online} /> {person.online ? 'Online' : 'Offline'}
                  </>
                }
              >
                <Button small kind="quiet" onClick={() => void act(() => store.removeConnection(person))}>
                  Remove
                </Button>
                <Button
                  small
                  kind="quiet"
                  className="hover:text-red"
                  onClick={() => void act(() => store.blockConnection(person))}
                >
                  Block
                </Button>
              </PersonRow>
            ))}
          </AnimatePresence>
        </Group>
      </div>
    </Page>
  );
}
