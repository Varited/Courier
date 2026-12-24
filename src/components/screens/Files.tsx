import { isHeld, isRunning, useCourierStore } from '../../state/courier-store';
import { Group, Page } from './Page';
import { InboxRow, TransferRow } from './rows';

export function InboxScreen() {
  const { inbox } = useCourierStore();
  return (
    <Page title="Inbox" intro="Files people want to send you. Accept one to start it.">
      <div className="divide-y divide-line border-y border-line">
        {inbox.length === 0 && <p className="py-4 text-ink-2">Nothing is waiting for you.</p>}
        {inbox.map((item) => (
          <InboxRow key={item.id} item={item} />
        ))}
      </div>
    </Page>
  );
}

export function TransfersScreen() {
  const { transfers } = useCourierStore();
  const running = transfers.filter(isRunning);
  const held = transfers.filter(isHeld);
  const finished = transfers.filter((item) => !isRunning(item) && !isHeld(item));
  return (
    <Page title="Transfers">
      {transfers.length === 0 && (
        <p className="text-ink-2">Nothing sent or received yet. Drop a file on the pill to start.</p>
      )}
      {running.length > 0 && (
        <Group title="In the air">
          {running.map((item) => (
            <TransferRow key={item.id} item={item} />
          ))}
        </Group>
      )}
      {held.length > 0 && (
        <Group title="On hold for them">
          {held.map((item) => (
            <TransferRow key={item.id} item={item} />
          ))}
        </Group>
      )}
      {finished.length > 0 && (
        <Group title="Finished">
          {finished.map((item) => (
            <TransferRow key={item.id} item={item} />
          ))}
        </Group>
      )}
    </Page>
  );
}
