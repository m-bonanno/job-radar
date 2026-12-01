import { api, type Status } from '../api.ts';
import { useAction } from '../hooks/useAction.ts';
import { timeAgo } from '../lib/format.ts';

const LLM_STATE = { idle: 'in attesa', scoring: 'sta valutando', 'llm-down': 'non raggiungibile' };

export function StatusView({ status, onRefresh }: { status?: Status; onRefresh: () => void }) {
  const { busy, msg, run } = useAction();
  if (!status) return <p className="empty">Caricamento…</p>;

  const poll = (source?: string) => run(async () => {
    const { started } = await api.poll(source);
    onRefresh();
    return started.length ? `Ricerca avviata: ${started.join(', ')}` : 'Nessuna fonte attiva da avviare.';
  });

  return (
    <section className="status">
      <div className="panels">
        <div className="panel">
          <h3>AI locale</h3>
          <p><span className={`dot ${status.llm.healthy ? 'good' : 'bad'}`} /> {status.llm.healthy ? 'llama-server attivo' : 'llama-server spento'}</p>
          <p className="subtle">{LLM_STATE[status.llm.state]} · {status.pending} annunci in coda</p>
        </div>
        <div className="panel">
          <h3>Telegram</h3>
          <p><span className={`dot ${status.telegram.configured ? 'good' : 'bad'}`} /> {status.telegram.configured ? 'bot configurato' : 'non configurato'}</p>
          <p className="subtle">Token e canale nel file .env</p>
        </div>
      </div>

      <table>
        <thead>
          <tr><th>Fonte</th><th>Stato</th><th>Ultima ricerca</th><th>Trovati</th><th>Nuovi</th><th /></tr>
        </thead>
        <tbody>
          {status.sources.map((s) => (
            <tr key={s.id}>
              <td><b>{s.label}</b><div className="subtle">ogni {s.pollMinutes} min</div></td>
              <td>
                {!s.enabled ? <span className="subtle">manca la chiave API</span>
                  : s.running ? <span>🔄 in corso</span>
                  : s.lastError ? <span className="bad" title={s.lastError}>⚠️ {s.lastError.slice(0, 80)}</span>
                  : <span className="ok">ok</span>}
              </td>
              <td>{timeAgo(s.lastRunAt) || '—'}</td>
              <td>{s.lastFound ?? '—'}</td>
              <td>{s.lastNew ?? '—'}</td>
              <td><button disabled={busy || !s.enabled || s.running} onClick={() => void poll(s.id)}>Cerca ora</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="savebar">
        <button className="primary" disabled={busy} onClick={() => void poll()}>Cerca ora su tutte le fonti</button>
        <span role="status" className={msg?.ok === false ? 'bad' : 'ok'}>{msg?.text}</span>
      </div>
    </section>
  );
}
