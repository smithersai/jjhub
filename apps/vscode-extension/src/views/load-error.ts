import * as vscode from "vscode";
import type { ApiError } from "../api";

/** Tree item shown when a view's data could not be loaded. */
export function loadErrorItem(what: string, error: ApiError): vscode.TreeItem {
  const item = new vscode.TreeItem(
    `Failed to load ${what}`,
    vscode.TreeItemCollapsibleState.None,
  );
  item.description = error.message;
  item.tooltip = error.message;
  item.iconPath = new vscode.ThemeIcon("error");
  return item;
}
