/**
 * 免命名新建时自动分配未占用名称：未命名文档.md、未命名文档 2.md…（对齐飞书/Notion）。
 * 仅按当前目录精确匹配；回收站或其他分组的同名文件不占用当前目录名称。
 */
export function nextUntitledName(
  existingPaths: readonly string[],
  dir: string,
  base: string,
  ext: string
): string {
  const prefix = dir ? `${dir.replace(/\/+$/, "")}/` : "";
  const used = new Set(existingPaths);
  const isFree = (name: string) => !used.has(`${prefix}${name}${ext}`);
  if (isFree(base)) return `${base}${ext}`;
  for (let i = 2; i < 10_000; i += 1) {
    const candidate = `${base} ${i}`;
    if (isFree(candidate)) return `${candidate}${ext}`;
  }
  return `${base} ${Date.now()}${ext}`;
}
