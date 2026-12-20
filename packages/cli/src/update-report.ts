import { describeApiPaths } from "./module-api-paths";
import {
  addedModuleReason,
  describeDowngrades,
  describeFalseRecords,
  describeRetiredDeploymentKeys,
  describeUnavailableModules,
  retiredDeploymentKeys,
  summarize,
  type UpdatePreview,
} from "./update";

/** Owned files whose template changed, with the upstream diff when the previous templates were given. */
function ownedTemplateNotes({ plan, upstream }: UpdatePreview): string {
  let text = "";
  if (plan.changes.some((change) => change.action === "review")) {
    text += upstream
      ? "\nTemplate changes to files you own (not applied):\n" +
        upstream.map(({ path, diff }) => diff || `${path}: new in this version's template.\n`).join("")
      : "\nreview: the template changed for a file you own. podo update never writes it; " +
        "podo diff <path> compares it with the new template, and --from <previous templates> shows what changed upstream.\n";
  }
  if (plan.ownedWithoutTemplate.length) {
    text +=
      `\n${plan.ownedWithoutTemplate.length} owned file(s) marked "differs from this version's template" come from a lock ` +
      "that does not record their template, so podo cannot tell a template change from your own edit. podo diff <path> " +
      "shows the difference; applying this update records the template so the next update reports only real template changes.\n";
  }
  return text;
}

/** What `podo update` prints without `--apply`, for the CLI and the MCP server. */
export function describeUpdatePreview(projectRoot: string, preview: UpdatePreview): string {
  const { plan, mergesUnchecked, recordsUnchecked } = preview;
  const counts = summarize(plan);
  const shown = plan.changes.filter((change) => change.action !== "up-to-date" && change.action !== "skip");
  let text =
    `podo update ${plan.fromVersion} -> ${plan.toVersion}  ` +
    `(template: ${plan.template}; modules: ${plan.modules.join(", ") || "none"})\n\n`;
  if (plan.moduleDowngrades.length) {
    text +=
      "WARN older external modules are installed than this project applied:\n" +
      `${describeDowngrades(plan.moduleDowngrades)}\n` +
      "--apply refuses until you install the recorded versions; the plan below would downgrade them.\n\n";
  }
  if (plan.addedModules.length) {
    const added = plan.addedModules.map((module) => `  ${module.name}  (${addedModuleReason(module)})`);
    text += `Modules to add:\n${added.join("\n")}\n\n`;
  }
  const apiPaths = describeApiPaths(plan.apiPaths, "add");
  if (apiPaths.length) text += `Direct API paths to add:\n${apiPaths.join("\n")}\n\n`;
  if (!shown.length && !plan.apiPaths.changed.length) {
    text += "Everything is up to date.\n";
  } else {
    for (const change of shown) {
      const path = change.fromPath ? `${change.fromPath} -> ${change.path}` : change.path;
      text += `  ${change.action.padEnd(9)} ${path}  (${change.note})\n`;
    }
    text +=
      `${shown.length ? "\n" : ""}${counts.update} update, ${counts.add} add, ${counts.move} move, ` +
      `${counts.remove} remove, ${counts.merge} merge, ${counts.conflict} conflict, ` +
      `${counts.keep} keep, ${counts.review} review. ` +
      `Dry-run — nothing was written. Re-run with --apply to write.\n`;
    if (mergesUnchecked) {
      text +=
        `WARN the ${counts.merge} merge(s) were not checked, so --apply may still leave conflict markers in them: ` +
        `${mergesUnchecked}\nPass the ${plan.fromVersion} templates with --from <dir> to check them.\n`;
    }
  }
  text += describeFalseRecords(preview.falseRecords);
  text += describeUnavailableModules(preview.unavailableModules);
  if (recordsUnchecked) {
    text +=
      "\nWARN PodoKit 1.16.1 or earlier wrote this project's lock, and it was not checked: a file you edited, or one of " +
      `your own, can show as update or remove above. ${recordsUnchecked}\n--apply checks it first and stops when it ` +
      `cannot. Pass the ${plan.fromVersion} templates with --from <dir> to check it without the npm registry.\n`;
  }
  text += ownedTemplateNotes(preview);
  const retiredKeys = describeRetiredDeploymentKeys(retiredDeploymentKeys(projectRoot));
  return retiredKeys ? `${text}\n${retiredKeys}` : text;
}
