import { toast } from "sonner";
import type { Dispatch, SetStateAction } from "react";
import { invalidateProgramStructure } from "@/lib/cache-groups";
import type { Program } from "@trainingai/shared/types/program";

/** Switches `program` on from the Programs list: shown at once, put back if the save fails. */
export async function activateProgramOptimistically(program: Program, ui: {
  programs: Program[];
  setPrograms: Dispatch<SetStateAction<Program[]>>;
  setBusy: (key: string | null) => void;
  reload: () => void;
}): Promise<void> {
  const switchedOn = new Set(ui.programs.filter(p => p.isActive).map(p => p.id));
  ui.setPrograms(prev => prev.map(p => ({ ...p, isActive: p.id === program.id })));
  ui.setBusy(`activate:${program.id}`);
  try {
    const res = await fetch("/api/workout-templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ program: { ...program, isActive: true } }),
    });
    if (!res.ok) throw new Error();
    await invalidateProgramStructure();
    toast.success(`"${program.name}" activated`);
    ui.reload(); // background refresh, not awaited
  } catch {
    // What was switched on before, or the Active mark would fall to the oldest program (#5194).
    ui.setPrograms(prev => prev.map(p => ({ ...p, isActive: switchedOn.has(p.id) })));
    toast.error("Failed to activate");
  } finally {
    ui.setBusy(null);
  }
}
