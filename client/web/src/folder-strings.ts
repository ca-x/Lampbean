import { countBooks, language } from "./strings";

const words = {
  oneFolder: ["1 folder", "1 个文件夹"], manyFolders: ["{value} folders", "{value} 个文件夹"],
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
  groupTitle: ["Group in a new folder", "合并到新文件夹"], groupIn: ["Location: {value}", "新文件夹位置：{value}"],
  anchor: ["Use the folder of", "使用这本书所在的位置"], keep: ["Keep folder", "保留文件夹"],
  emptyTitle: ["Keep the empty folder?", "保留空文件夹？"], emptyHint: ["The last book has left “{value}”.", "“{value}”中的最后一本书已移出。"],
  noLongerEmpty: ["“{value}” has new contents and was kept.", "“{value}”已有新内容，已保留。"],
  moveUp: ["Move up to {value}", "移到上一级 · {value}"], dragHint: ["Drag onto another book to group them.", "拖到另一本书上即可合并。"],
  limit: ["Move up to 256 books at a time.", "每次最多可移动 256 本书。"]
} as const;

export function ft(key: keyof typeof words, value = "") {
  return words[key][language() === "zh-CN" ? 1 : 0].replace("{value}", () => value);
}


export function folderContentsCount(books:number, folders:number) {
  return [books || !folders ? countBooks(books) : "",
    folders ? ft(folders===1?"oneFolder":"manyFolders",String(folders)) : ""].filter(Boolean).join(" · ");
}
