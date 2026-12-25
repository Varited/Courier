import { motion, useReducedMotionConfig } from 'motion/react';
import { useCourierStore } from '../../state/courier-store';
import { FlightMap } from '../FlightMap';
import { Sky } from '../Sky';
import { Button } from '../ui';
import { InboxRow, TransferRow } from './rows';

export function HomeScreen() {
  const store = useCourierStore();
  const reduceMotion = useReducedMotionConfig();
  const alone = store.connections.length === 0;

  return (
    <div className="flex h-full flex-col">
      <section className="relative min-h-[430px] md:min-h-[340px] flex-1 overflow-hidden" aria-label="Your people">
        <div className={alone ? undefined : 'opacity-25'}>
          <Sky hurried={store.activeTransfer !== null} />
        </div>
        {!alone && <FlightMap />}
        <motion.div
          className="pointer-events-none relative max-w-[17.5rem] p-6 sm:max-w-md sm:p-8"
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          <h1 className="display text-[32px] sm:text-[44px]">
            {alone ? 'Add someone to send to.' : 'Drop a file on someone.'}
          </h1>
          <p className="mt-3 max-w-72 text-[15px] text-ink-2">
            {alone
              ? 'Look them up by their exact username. Once they accept, they appear here.'
              : 'They choose whether to accept it. If they are away, it can wait for them, sealed, for 7 days.'}
          </p>
          {alone && (
            <Button
              kind="primary"
              className="pointer-events-auto mt-5"
              onClick={() => store.setScreen('Connections')}
            >
              Find someone
            </Button>
          )}
        </motion.div>
      </section>

      <div className="grid shrink-0 border-t border-line bg-sheet md:grid-cols-2">
        <section className="min-w-0 px-6 pb-2 pt-4 md:border-r md:border-line" aria-labelledby="home-waiting">
          <h2 id="home-waiting" className="text-[15px] font-semibold">
            Waiting for your answer
          </h2>
          <div className="mt-1 divide-y divide-line">
            {store.inbox.length === 0 && <p className="py-3 text-ink-2">Nobody is sending you anything.</p>}
            {store.inbox.slice(0, 2).map((item) => (
              <InboxRow key={item.id} item={item} />
            ))}
          </div>
        </section>
        <section className="min-w-0 border-t border-line px-6 pb-2 pt-4 md:border-t-0" aria-labelledby="home-recent">
          <h2 id="home-recent" className="text-[15px] font-semibold">
            Recent
          </h2>
          <div className="mt-1 divide-y divide-line">
            {store.transfers.length === 0 && <p className="py-3 text-ink-2">Files you send and receive show up here.</p>}
            {store.transfers.slice(0, 2).map((item) => (
              <TransferRow key={item.id} item={item} />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
