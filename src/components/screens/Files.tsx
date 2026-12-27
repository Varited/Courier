import { Search } from 'lucide-react';
import { useState } from 'react';
import { filterInbox, filterTransfers } from '../../lib/ai';
import { isHeld, isRunning, useCourierStore } from '../../state/courier-store';
import { Group, Page } from './Page';
import { InboxRow, TransferRow } from './rows';

function SmartSearchInput({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <div className="relative mb-5">
      <Search
        size={15}
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-2"
      />
      <input
        type="search"
        value={value}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="h-10 w-full rounded-[10px] bg-raised pl-9 pr-3 text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--line)] placeholder:text-ink-2/70"
      />
    </div>
  );
}

export function InboxScreen() {
  const { inbox } = useCourierStore();
  const [query, setQuery] = useState('');
  const visible = filterInbox(inbox, query);
  return (
    <Page title="Inbox" intro="Files people want to send you. Accept one to start it.">
      {inbox.length > 0 && (
        <SmartSearchInput
          label="Search inbox"
          value={query}
          onChange={setQuery}
          placeholder='Try "pdf from ada", "zip", or "over 10 mb"'
        />
      )}
      <div className="divide-y divide-line border-y border-line">
        {inbox.length === 0 && <p className="py-4 text-ink-2">Nothing is waiting for you.</p>}
        {inbox.length > 0 && visible.length === 0 && (
          <p className="py-4 text-ink-2">No waiting files match &ldquo;{query}&rdquo;.</p>
        )}
        {visible.map((item) => (
          <InboxRow key={item.id} item={item} />
        ))}
      </div>
    </Page>
  );
}

export function TransfersScreen() {
  const { transfers } = useCourierStore();
  const [query, setQuery] = useState('');
  const filtered = filterTransfers(transfers, query);
  const running = filtered.filter(isRunning);
  const held = filtered.filter(isHeld);
  const finished = filtered.filter((item) => !isRunning(item) && !isHeld(item));
  return (
    <Page title="Transfers">
      {transfers.length > 0 && (
        <SmartSearchInput
          label="Search transfers"
          value={query}
          onChange={setQuery}
          placeholder='Try "failed offline", "large videos", or "pdf from ada"'
        />
      )}
      {transfers.length === 0 && (
        <p className="text-ink-2">Nothing sent or received yet. Drop a file on the pill to start.</p>
      )}
      {transfers.length > 0 && filtered.length === 0 && (
        <p className="text-ink-2">No transfers match &ldquo;{query}&rdquo;.</p>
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
