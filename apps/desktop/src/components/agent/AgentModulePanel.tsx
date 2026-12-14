import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { FullAccessRiskDialog } from "./FullAccessRiskDialog";
import {
  INSTALLED_VIA_SKILLS_DESCRIPTION,
  type AgentInstalledSkillGroup,
  type AgentSkillInfo
} from "../../lib/agentSkillData";
import type { AgentDefinition } from "../../lib/agentDefinitions";
import { describePermissionInteraction, type AgentPermissionReply, type PermissionInteraction } from "../../lib/agentPermissions";
import { Confirmation, ConfirmationAction, ConfirmationActions } from "../ai-elements/confirmation";
import { AGENT_RECOMMENDED_SKILLS, type AgentSkillSearchResult } from "../../lib/agentSkillMarketplace";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from "../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "../ui/select";
import { Switch } from "../ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { cn } from "../../lib/utils";

export type AgentModuleTab = "agents" | "permissions" | "skills";

type AgentModulePanelProps = {
  open: boolean;
  activeTab: AgentModuleTab;
  agentSearch: string;
  agentsLoading: boolean;
  agentsError: string;
  visibleAgents: AgentDefinition[];
  activeAgent: string;
  autoAcceptPermissions: boolean;
  permissionPreset?: "default" | "auto_review" | "full_access";
  onApplyPermissionPreset?: (preset: "default" | "auto_review" | "full_access") => void;
  permissionLoading: boolean;
  activePermissions: PermissionInteraction[];
  skillsLoading: boolean;
  skillsError: string;
  skills: AgentSkillInfo[];
  filteredSkills: AgentSkillInfo[];
  groupedSkills: AgentInstalledSkillGroup[];
  skillSearchResults: AgentSkillSearchResult[];
  skillInstallScope: "project" | "global";
  skillBusy: boolean;
  skillInstallingSpec: string;
  skillInstallLog: string;
  skillInstallSpec: string;
  skillSearchQuery: string;
  skillSourceKind: "url" | "path";
  skillSourceInput: string;
  skillListFilter: "all" | "global" | "project" | "source";
  skillListQuery: string;
  skillRemovingKey: string;
  onClose: () => void;
  onTabChange: (tab: AgentModuleTab) => void;
  onAgentSearchChange: (value: string) => void;
  onRefreshAgents: () => void;
  onApplyAgent: (name: string) => void;
  onToggleAutoAccept: () => void;
  onRefreshPermissions: () => void;
  onSendPermissionReply: (requestId: string, reply: AgentPermissionReply) => void;
  onRefreshSkills: () => void;
  onSkillInstallScopeChange: (scope: "project" | "global") => void;
  onSkillInstallSpecChange: (value: string) => void;
  onSkillSearchQueryChange: (value: string) => void;
  onSearchSkillRegistry: () => void;
  onInstallSkill: (spec?: string, scope?: "project" | "global") => void;
  onSkillSourceKindChange: (kind: "url" | "path") => void;
  onSkillSourceInputChange: (value: string) => void;
  onAddSkillSource: () => void;
  onSkillListFilterChange: (value: "all" | "global" | "project" | "source") => void;
  onSkillListQueryChange: (value: string) => void;
  onReferenceSkill: (skill: AgentSkillInfo) => void;
  onRemoveSkill: (skill: AgentSkillInfo) => void;
  onRemoveSkillGroup: (group: AgentInstalledSkillGroup) => void;
};

export function AgentModulePanel(props: AgentModulePanelProps) {
  if (!props.open) return null;

  return (
    <Dialog open={props.open} onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogContent className="flex max-h-[min(760px,calc(100dvh-32px))] w-[min(920px,calc(100dvw-32px))] flex-col overflow-hidden p-0">
        <DialogHeader className="flex-row items-start justify-between gap-4 border-b border-border p-4">
          <div className="grid min-w-0 gap-1">
            <Badge variant="outline" className="w-fit normal-case tracking-normal">Giteam Modules</Badge>
            <DialogTitle>Agent / 权限 / Skills</DialogTitle>
            <DialogDescription className="sr-only">管理 Giteam 的 agent、权限与 skills。</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon" aria-label="关闭 Giteam 模块">
              <X data-icon="inline-start" aria-hidden="true" />
            </Button>
          </DialogClose>
        </DialogHeader>
        <div className="border-b border-border p-3">
          <ToggleGroup
            type="single"
            value={props.activeTab}
            onValueChange={(value) => {
              if (value) props.onTabChange(value as AgentModuleTab);
            }}
            variant="outline"
            size="sm"
            className="justify-start overflow-x-auto"
          >
            {([
              ["agents", "Agents"],
              ["permissions", `权限${props.activePermissions.length ? ` (${props.activePermissions.length})` : ""}`],
              ["skills", "Skills"]
            ] as Array<[AgentModuleTab, string]>).map(([tab, label]) => (
              <ToggleGroupItem key={tab} value={tab}>{label}</ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {props.activeTab === "agents" ? <AgentsSection {...props} /> : null}
          {props.activeTab === "permissions" ? <PermissionsSection {...props} /> : null}
          {props.activeTab === "skills" ? <SkillsSection {...props} /> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ModuleEmpty({ title, description, danger = false }: { title: string; description?: string; danger?: boolean }) {
  return (
    <Empty className={cn("min-h-24 flex-none border border-dashed border-border bg-muted/30 p-4 md:p-6", danger && "border-destructive/40 bg-destructive/10")}>
      <EmptyHeader>
        <EmptyTitle className="text-sm">{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
    </Empty>
  );
}

function SkillScopeBadge({ scope, children }: { scope?: string; children?: ReactNode }) {
  const normalized = scope || "source";
  return (
    <Badge
      variant={normalized === "global" ? "default" : normalized === "project" ? "secondary" : "outline"}
      className="shrink-0 normal-case tracking-normal"
    >
      {children || (normalized === "global" ? "Global" : normalized === "project" ? "Repo" : "Source")}
    </Badge>
  );
}

function AgentsSection(props: AgentModulePanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <ModuleEmpty
        title="使用 task(plan) 委派规划"
        description="Build/Plan 模式切换已移除。需要规划时，请让助手调用 task(plan) 子 agent。"
      />
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <Input className="h-10 rounded-lg" placeholder="搜索 agent" value={props.agentSearch} onChange={(event) => props.onAgentSearchChange(event.target.value)} />
        <Button variant="outline" size="sm" onClick={props.onRefreshAgents} disabled={props.agentsLoading}>刷新</Button>
      </div>
      {props.agentsError ? <ModuleEmpty title="Agent 加载失败" description={props.agentsError} danger /> : null}
      {props.visibleAgents.length === 0 ? <ModuleEmpty title="没有匹配的 Agent" description="试试清空搜索词或刷新 Giteam agent 列表。" /> : null}
      <div className="grid gap-2">
        {props.visibleAgents.map((agent) => (
          <Card key={agent.name} className={cn("rounded-lg shadow-none transition-colors", agent.name === props.activeAgent && "border-primary/40 bg-primary/5")}>
            <CardContent className="grid gap-3 p-3 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.5fr)_auto] md:items-center">
              <strong className="truncate text-sm font-semibold">@{agent.name}</strong>
              <span className="truncate text-sm text-muted-foreground">{agent.description || agent.mode || "agent"}</span>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="secondary" className="normal-case tracking-normal">{agent.mode || "all"}</Badge>
                {agent.native ? <Badge variant="outline" className="normal-case tracking-normal">native</Badge> : null}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function PermissionsSection(props: AgentModulePanelProps) {
  const [fullAccessConfirmOpen, setFullAccessConfirmOpen] = useState(false);
  const preset = props.permissionPreset || (props.autoAcceptPermissions ? "auto_review" : "default");
  return (
    <div className="flex flex-col gap-3">
      <FullAccessRiskDialog
        open={fullAccessConfirmOpen}
        onOpenChange={setFullAccessConfirmOpen}
        onConfirm={() => {
          setFullAccessConfirmOpen(false);
          props.onApplyPermissionPreset?.("full_access");
        }}
      />
      <Card className="rounded-lg shadow-none">
        <CardContent className="flex items-center justify-between gap-4 p-3">
          <div className="grid min-w-0 gap-1">
            <strong className="text-sm font-semibold">权限模式</strong>
            <small className="text-sm text-muted-foreground">与输入框同步：请求批准 / 替我审批 / 完全访问（放开工作区围栏）。</small>
          </div>
          {props.onApplyPermissionPreset ? (
            <Select
              value={preset}
              onValueChange={(value) => {
                if (value === "full_access") {
                  setFullAccessConfirmOpen(true);
                  return;
                }
                if (value === "default" || value === "auto_review") {
                  props.onApplyPermissionPreset?.(value);
                }
              }}
            >
              <SelectTrigger className="h-8 w-36 rounded-md bg-muted/30 text-sm" aria-label="权限模式">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="default">请求批准</SelectItem>
                  <SelectItem value="auto_review">替我审批</SelectItem>
                  <SelectItem value="full_access">完全访问</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          ) : (
            <Switch checked={props.autoAcceptPermissions} aria-label="自动允许授权" onCheckedChange={props.onToggleAutoAccept} />
          )}
        </CardContent>
      </Card>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" size="sm" onClick={props.onRefreshPermissions} disabled={props.permissionLoading}>刷新权限请求</Button>
      </div>
      {props.activePermissions.length === 0 ? (
        <ModuleEmpty title="当前没有待处理授权" />
      ) : (
        <div className="grid gap-2">
          {props.activePermissions.map((req) => {
            const view = describePermissionInteraction(req);
            // 我们的权限请求只在 pending 阶段渲染(回复后即从列表移除),
            // 适配为 Confirmation 的 approval-requested 状态。
            return (
              <Confirmation
                key={req.id}
                approval={{ id: req.id }}
                state="approval-requested"
                className="rounded-lg shadow-none"
              >
                <div className="grid gap-3 p-3 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.6fr)_auto] md:items-center">
                  <strong className="truncate text-sm font-semibold">{view.tool}</strong>
                  <code className="truncate rounded-md bg-muted/40 px-2 py-1 text-xs text-muted-foreground">{view.target || "*"}</code>
                  <ConfirmationActions>
                    <ConfirmationAction variant="outline" size="sm" onClick={() => props.onSendPermissionReply(req.id, "once")}>本次</ConfirmationAction>
                    <ConfirmationAction variant="contrast" size="sm" onClick={() => props.onSendPermissionReply(req.id, "always")}>总是</ConfirmationAction>
                    <ConfirmationAction variant="destructive" size="sm" onClick={() => props.onSendPermissionReply(req.id, "reject")}>拒绝</ConfirmationAction>
                  </ConfirmationActions>
                </div>
              </Confirmation>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SkillsSection(props: AgentModulePanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={props.onRefreshSkills} disabled={props.skillsLoading}>刷新 Skills</Button>
        {props.skillsError ? <Badge variant="destructive" className="normal-case tracking-normal">{props.skillsError}</Badge> : null}
      </div>
      <Card className="rounded-lg shadow-none">
        <CardContent className="grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <div className="grid gap-1">
            <Badge variant="outline" className="w-fit normal-case tracking-normal">Skill command center</Badge>
            <CardTitle className="text-base">搜索、安装、区分范围，一屏完成</CardTitle>
            <p className="m-0 text-sm text-muted-foreground">默认推荐全局安装通用能力；项目特定规范、私有工作流或团队模板建议安装到当前仓库。</p>
          </div>
          <div className="flex flex-wrap gap-2 md:justify-end">
            <Badge variant="secondary" className="normal-case tracking-normal">{props.skills.filter((skill: AgentSkillInfo) => skill.scope === "global").length} Global</Badge>
            <Badge variant="secondary" className="normal-case tracking-normal">{props.skills.filter((skill: AgentSkillInfo) => skill.scope === "project").length} Repo</Badge>
            <Badge variant="outline" className="normal-case tracking-normal">{props.skillSearchResults.length} Results</Badge>
          </div>
        </CardContent>
      </Card>
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <span className="text-xs font-medium text-muted-foreground">安装范围</span>
        <ToggleGroup type="single" value={props.skillInstallScope} onValueChange={(value) => { if (value) props.onSkillInstallScopeChange(value as "project" | "global"); }} variant="outline" size="sm">
          <ToggleGroupItem value="project">当前仓库</ToggleGroupItem>
          <ToggleGroupItem value="global">全局通用</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {props.skillBusy ? (
        <ModuleEmpty title="正在安装 Skill" description="会从 skills.sh / GitHub 拉取内容，完成后自动刷新 Giteam Skills 列表。" />
      ) : null}
      {(props.skillBusy || props.skillInstallingSpec || props.skillInstallLog) ? (
        <Card className="rounded-lg shadow-none">
          <CardHeader className="flex-row items-center justify-between gap-3 p-3">
            <CardTitle>安装日志</CardTitle>
            <Badge variant="secondary" className="normal-case tracking-normal">{props.skillInstallingSpec || "最近一次安装"}</Badge>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            <pre className="max-h-32 overflow-auto rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">{props.skillInstallLog || `正在启动安装 ${props.skillInstallingSpec || "skill"}...`}</pre>
          </CardContent>
        </Card>
      ) : null}
      <div className="grid gap-2 md:grid-cols-2">
        {AGENT_RECOMMENDED_SKILLS.map((skill) => (
          <Card key={skill.spec} className="rounded-lg shadow-none">
            <CardContent className="grid gap-2 p-3">
              <div className="flex items-center justify-between gap-2">
                <Badge variant="outline" className="normal-case tracking-normal">{skill.tone}</Badge>
                <small className="text-xs text-muted-foreground">{skill.installs}</small>
              </div>
              <strong className="text-sm font-semibold">{skill.title}</strong>
              <p className="m-0 text-xs text-muted-foreground">{skill.description}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => props.onSkillInstallSpecChange(skill.spec)}>填入</Button>
                <Button variant="contrast" size="sm" onClick={() => props.onInstallSkill(skill.spec, props.skillInstallScope)} disabled={props.skillBusy}>安装</Button>
              </div>
              <code className="truncate rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">{skill.spec}</code>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-2">
        <Input
          className="h-10 rounded-lg"
          placeholder="搜索 skills，例如 frontend / react / testing"
          value={props.skillSearchQuery}
          onChange={(event) => props.onSkillSearchQueryChange(event.target.value)}
          onKeyDown={(event) => {
            // IME 组合中的回车是选词，不触发搜索。
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") props.onSearchSkillRegistry();
          }}
        />
      </div>
      {props.skillSearchResults.length > 0 ? (
        <div className="grid gap-2">
          {props.skillSearchResults.map((result) => (
            <Card key={result.spec} className="rounded-lg shadow-none">
              <CardContent className="grid gap-3 p-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                <div className="grid min-w-0 gap-1">
                  <strong className="truncate text-sm font-semibold">{result.skill}</strong>
                  <span className="truncate text-xs text-muted-foreground">{result.package}</span>
                  <span className="truncate text-xs text-muted-foreground">{result.installs ? `${result.installs} installs` : result.url}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => props.onSkillInstallSpecChange(result.installSpec || result.spec)}>填入</Button>
                <Button variant="contrast" size="sm" onClick={() => props.onInstallSkill(result.installSpec || result.spec, props.skillInstallScope)} disabled={props.skillBusy}>安装</Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}
      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto]">
        <Input className="h-10 rounded-lg" placeholder="skills.sh 条目，如 anthropics/skills@frontend-design" value={props.skillInstallSpec} onChange={(event) => props.onSkillInstallSpecChange(event.target.value)} />
        <Button variant="contrast" size="sm" onClick={() => props.onInstallSkill(undefined, props.skillInstallScope)} disabled={props.skillBusy}>从 skills.sh 安装</Button>
      </div>
      <div className="grid gap-2 md:grid-cols-[160px_minmax(0,1fr)_auto]">
        <Select value={props.skillSourceKind} onValueChange={(value) => props.onSkillSourceKindChange(value as "url" | "path")}>
          <SelectTrigger className="h-10 rounded-lg">
            <SelectValue placeholder="选择来源类型" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="url">URL / GitHub</SelectItem>
              <SelectItem value="path">本地路径</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Input className="h-10 rounded-lg" placeholder={props.skillSourceKind === "url" ? "owner/repo 或 https://github.com/..." : "/path/to/skill"} value={props.skillSourceInput} onChange={(event) => props.onSkillSourceInputChange(event.target.value)} />
        <Button variant="outline" size="sm" onClick={props.onAddSkillSource} disabled={props.skillBusy}>安装到 pi</Button>
      </div>
      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_220px] md:items-center">
        <div className="min-w-0">
          <ToggleGroup type="single" value={props.skillListFilter} onValueChange={(value) => { if (value) props.onSkillListFilterChange(value as "all" | "global" | "project" | "source"); }} variant="outline" size="sm">
            {([
              ["all", `全部 ${props.skills.length}`],
              ["global", `Global ${props.skills.filter((skill) => skill.scope === "global").length}`],
              ["project", `Repo ${props.skills.filter((skill) => skill.scope === "project").length}`],
              ["source", `Source ${props.skills.filter((skill) => (skill.scope || "source") === "source").length}`]
            ] as Array<["all" | "global" | "project" | "source", string]>).map(([filter, label]) => (
              <ToggleGroupItem key={filter} value={filter}>{label}</ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <Input className="h-10 rounded-lg" placeholder="过滤已安装 skills" value={props.skillListQuery} onChange={(event) => props.onSkillListQueryChange(event.target.value)} />
      </div>
      {props.skills.length === 0 ? <ModuleEmpty title="暂无 Skills" description="Giteam 会扫描项目 .pi/skills 与全局 pi-agent/skills。" /> : null}
      {props.skills.length > 0 && props.filteredSkills.length === 0 ? <ModuleEmpty title="没有匹配当前过滤条件的 Skill" /> : null}
      <div className="grid gap-2">
        {props.groupedSkills.map((group) => {
          const removing = group.removableItems.some((skill) => props.skillRemovingKey === `${skill.scope || "source"}:${skill.name}:${skill.path || skill.location || ""}`);
          const singleSkill = group.items[0];
          const canRenderFlat = group.items.length === 1
            && !!singleSkill
            && (singleSkill.sourceGroup || "").trim() === ""
            && group.name.trim() === singleSkill.name.trim();
          if (canRenderFlat) {
            const skill = singleSkill;
            const scope = skill.scope || "source";
            const scopeLabel = scope === "global" ? "Global" : scope === "project" ? "Repo" : "Source";
            return (
              <Card key={group.name} className="rounded-lg shadow-none">
                <CardContent className="grid gap-3 p-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                  <div className="grid min-w-0 gap-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <strong className="truncate text-sm font-semibold">{skill.name}</strong>
                      <SkillScopeBadge scope={scope}>{scopeLabel}</SkillScopeBadge>
                    </div>
                    <span className="truncate text-xs text-muted-foreground">{skill.description || INSTALLED_VIA_SKILLS_DESCRIPTION}</span>
                    <span className="truncate text-xs text-muted-foreground">{skill.path || skill.location || skill.license || "skill"}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => props.onReferenceSkill(skill)}>查看</Button>
                  <Button variant="destructive" size="sm" disabled={group.removableItems.length === 0 || removing} onClick={() => props.onRemoveSkill(skill)}>{removing ? "Removing" : "Uninstall"}</Button>
                  </div>
                </CardContent>
              </Card>
            );
          }
          return (
            <Card key={group.name} className="rounded-lg shadow-none">
              <CardContent className="grid gap-3 p-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                <div className="grid min-w-0 gap-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <strong className="truncate text-sm font-semibold">{group.name}</strong>
                    <SkillScopeBadge scope="project">{group.items.length} 项</SkillScopeBadge>
                  </div>
                  <span className="truncate text-xs text-muted-foreground">{group.items.map((skill) => skill.name).join(" · ") || "No description"}</span>
                  <span className="truncate text-xs text-muted-foreground">{group.items[0]?.path || group.items[0]?.location || group.items[0]?.license || "skill"}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => props.onReferenceSkill(group.items[0])}>查看</Button>
                <Button variant="destructive" size="sm" disabled={group.removableItems.length === 0 || removing} onClick={() => props.onRemoveSkillGroup(group)}>{removing ? "Removing" : "Uninstall"}</Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
