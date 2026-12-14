/**
 * 会话消息 fetch 锁(纯命令式,无 UI 语义)。
 *
 * 减法后的最终形态:同一会话只跑一个 fetch,重入去重(已加载且有内容)与完成
 * 防抖(锁释放到落地提交的窗口)都在 beginFetch 一处判定。UI 的「加载中」完全
 * 由数据派生(会话未 loaded / 切换意图未落地),不经过本类——曾经的 UI 门 +
 * fetch 锁双相位 + 看门狗 + state 镜像层层防御已全部删除:防线越多,「无人
 * 关门」类 bug 的存在空间越大(2026-12-14 数轮实证)。
 */
export interface AgentLoadGateRequestOptions {
  /** 对账/刷新语义:无视重入去重与完成防抖,强制放行。 */
  force?: boolean;
  /** 调用方快照:该会话是否已加载(ref 读,勿传渲染闭包)。 */
  loaded?: boolean;
  /** 调用方快照:该会话是否已有可展示消息。 */
  hasMessages?: boolean;
}

export class AgentSessionLoadGate {
  private fetching = new Set<string>();
  /** 完成时间戳:只负责挡「锁已释放但 transition 落地提交晚 ~1s」的窗口竞态,
   * 不是去重真相源——稳态重入去重由调用方快照(loaded/hasMessages)判定。
   * 教训(2026-12-14「大多数会话卡加载中」):done 曾做成永久 Set,而会话对象
   * 可被重建为 loaded:false(跨 repo 切换 agentSessions 整表替换,重进时插入
   * 全新对象),done 永久挡下 fetch → loaded 永远翻不回 true → 永久加载中。
   * 快照与 done 脱节时必须放行重拉,窗口过期即自愈。 */
  private doneAt = new Map<string, number>();
  /** 落地提交窗口实测 ~1s,取 2s 留裕量。 */
  private static DONE_WINDOW_MS = 2000;

  /** 唯一入口。返回 false = 被去重挡下(调用方直接返回,不 fetch)。 */
  beginFetch(sid: string, opts: AgentLoadGateRequestOptions = {}): boolean {
    const id = sid.trim();
    if (!id || this.fetching.has(id)) return false;
    if (!opts.force) {
      // 稳态去重:快照已 loaded(或已有内容)→ 不重拉。快照读自同步镜像 ref,
      // 是会话状态的真相源;被对账/重置后它会变回 false,由它说话才不会挡死。
      if (opts.loaded === true || opts.hasMessages === true) return false;
      // 完成窗口防抖:仅覆盖落地提交窗口内的重入,窗口外不挡。
      const done = this.doneAt.get(id);
      if (done !== undefined && Date.now() - done < AgentSessionLoadGate.DONE_WINDOW_MS) return false;
    }
    this.fetching.add(id);
    return true;
  }

  /** 唯一出口,配 finally 必达。 */
  endFetch(sid: string): void {
    const id = sid.trim();
    if (!id || !this.fetching.delete(id)) return;
    this.doneAt.set(id, Date.now());
  }

  isFetching(sid: string): boolean {
    const id = sid.trim();
    return Boolean(id) && this.fetching.has(id);
  }
}
