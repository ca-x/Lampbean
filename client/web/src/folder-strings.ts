import { language } from "./strings";

const words = {
  folder: ["Folder", "文件夹"], root: ["Shelf root", "书架根目录"],
  current: ["Current folder", "当前文件夹"], parent: ["Parent folder", "上级文件夹"],
  up: ["Up to", "返回上级"], open: ["Open folder", "打开文件夹"], search: ["Find a folder", "搜索文件夹"],
  newFolder: ["New folder", "新建文件夹"], name: ["Folder name", "文件夹名称"], create: ["Create folder", "创建文件夹"],
  edit: ["Rename or move", "重命名或移动"], remove: ["Delete folder", "删除文件夹"],
  deleteHint: ["Its books and subfolders will move to “{value}”.", "其中的书籍和子文件夹将移至“{value}”。"],
  destination: ["Move books to", "移动书籍到"], move: ["Move here", "移到这里"],
  destinationCount: ["Move {value} books to", "将 {value} 本书移动到"],
  moved: ["Moved to “{value}”.", "已移至“{value}”。"], invalid: ["Use a folder name of up to 200 UTF-8 bytes without control characters.", "文件夹名称须在 200 个 UTF-8 字节以内，且不能含有控制字符。"],
  duplicate: ["A folder with this name already exists here.", "此处已有同名文件夹。"],
  collision: ["Rename the subfolders that have matching names in the parent folder before deleting.", "上级文件夹中已有同名子文件夹，请先重命名再删除。"],
  unavailable: ["A book or folder is no longer here. Refresh the shelf and try again.", "书籍或文件夹的位置已变动，请刷新书架后重试。"],
  cycle: ["Choose a destination outside this folder.", "请选择此文件夹以外的位置。"],
  offline: ["Reconnect to organize folders.", "联网后即可整理文件夹。"],
  limit: ["Move up to 256 books at a time.", "每次最多可移动 256 本书。"]
} as const;

export function ft(key: keyof typeof words, value = "") {
  return words[key][language() === "zh-CN" ? 1 : 0].replace("{value}", () => value);
}
