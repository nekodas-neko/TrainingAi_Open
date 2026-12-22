import { alertSignature, type Alert } from './models.ts';
export type ScheduledAlert = { id: string; signature: string };
export type AlertService = {
  list: () => Promise<ScheduledAlert[]>;
  schedule: (alert: Alert) => Promise<void>;
  cancel: (id: string) => Promise<void>;
};
export class AlertScheduler {
  private wanted: Alert[] = [];
  private keep: ((id: string) => boolean) | undefined;
  private revision = 0;
  private running: Promise<void> | null = null;
  constructor(private service: AlertService) {}
  /** `keep` names scheduled alerts to leave alone when they are not in `alerts`: an answer not known yet is not a cancel. */
  reconcile(alerts: Alert[], keep?: (id: string) => boolean) {
    this.wanted = alerts;
    this.keep = keep;
    this.revision++;
    return (this.running ??= this.run().finally(() => {
      this.running = null;
    }));
  }
  private async run() {
    let handled = -1;
    while (handled !== this.revision) {
      handled = this.revision;
      const wanted = this.wanted;
      const keep = this.keep;
      const existing = await this.service.list();
      if (handled !== this.revision) continue;
      const desired = new Map(wanted.map((row) => [row.id, row]));
      const same = new Set<string>();
      for (const row of existing) {
        const next = desired.get(row.id);
        if (next && row.signature === alertSignature(next)) same.add(row.id);
        else if (!next && keep?.(row.id)) continue;
        else await this.service.cancel(row.id);
        if (handled !== this.revision) break;
      }
      if (handled !== this.revision) continue;
      for (const row of wanted) {
        if (same.has(row.id)) continue;
        await this.service.schedule(row);
        if (handled !== this.revision) {
          await this.service.cancel(row.id);
          break;
        }
      }
    }
  }
}
