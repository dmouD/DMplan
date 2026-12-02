import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Paperclip,
  Send,
  Sparkles,
} from 'lucide-react';
import skillMdRaw from '../../docs/skills/dmplan-card-maker/SKILL.md?raw';
import importSpecRaw from '../../docs/skills/dmplan-card-maker/references/import-spec.md?raw';
import samplePackRaw from '../../docs/skills/dmplan-card-maker/examples/sample-study-pack.md?raw';
import { getDesktopAPI, openExternalLink } from '../core/storage';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

export const DMPLAN_SKILL_RAW_URL =
  'https://raw.githubusercontent.com/dmouD/DMplan/main/docs/skills/dmplan-card-maker/SKILL.md';

export type BrandIconId =
  | 'ai-openai'
  | 'ai-claude'
  | 'ai-grok'
  | 'ai-deepseek'
  | 'ai-codex'
  | 'ai-claudecode'
  | 'ai-cursor'
  | 'ai-devin'
  | 'ai-githubcopilot'
  | 'ai-opencode'
  | 'ai-qoder'
  | 'ai-mcp';

export interface AiLaunchTarget {
  id: string;
  label: string;
  icon: BrandIconId;
  pattern: string;
  hint?: string;
}

// Strictly aligned with HXCN_Astro_BrushUp PageTitle.astro web & local Agent deep-link registry
export const AI_WEB_TARGETS: AiLaunchTarget[] = [
  {
    id: 'chatgpt',
    label: '在 ChatGPT 打开',
    icon: 'ai-openai',
    pattern: 'https://chatgpt.com/?q={P}',
    hint: 'chatgpt.com',
  },
  {
    id: 'claude-web',
    label: '在 Claude 打开',
    icon: 'ai-claude',
    pattern: 'https://claude.ai/new?q={P}',
    hint: 'claude.ai',
  },
  {
    id: 'grok',
    label: '在 Grok 打开',
    icon: 'ai-grok',
    pattern: 'https://grok.com/?q={P}',
    hint: 'grok.com',
  },
  {
    id: 'deepseek',
    label: '在 DeepSeek 打开',
    icon: 'ai-deepseek',
    pattern: 'https://chat.deepseek.com/?q={P}',
    hint: 'chat.deepseek.com',
  },
];

export const AI_AGENT_TARGETS: AiLaunchTarget[] = [
  {
    id: 'codex',
    label: '在 Codex 打开',
    icon: 'ai-codex',
    pattern: 'codex://new?prompt={P}',
    hint: 'codex://',
  },
  {
    id: 'claude-desktop',
    label: '在 Claude Desktop 打开',
    icon: 'ai-claude',
    pattern: 'claude://claude.ai/new?q={P}',
    hint: 'claude://',
  },
  {
    id: 'claude-code',
    label: '在 Claude Code 打开',
    icon: 'ai-claudecode',
    pattern: 'claude-cli://open?q={P}',
    hint: 'claude-cli://',
  },
  {
    id: 'cursor',
    label: '在 Cursor 打开',
    icon: 'ai-cursor',
    pattern: 'cursor://anysphere.cursor-deeplink/prompt?text={P}',
    hint: 'cursor://',
  },
  {
    id: 'devin',
    label: '在 Devin 打开',
    icon: 'ai-devin',
    pattern: 'windsurf://cascade/newChat?prompt={P}',
    hint: 'windsurf://',
  },
  {
    id: 'github-copilot',
    label: '在 GitHub Copilot 打开',
    icon: 'ai-githubcopilot',
    pattern: 'ghapp://session/new?prompt={P}',
    hint: 'ghapp://',
  },
  {
    id: 'opencode',
    label: '在 OpenCode 打开',
    icon: 'ai-opencode',
    pattern: 'opencode://new-session?prompt={P}',
    hint: 'opencode://',
  },
  {
    id: 'qoder',
    label: '在 Qoder 打开',
    icon: 'ai-qoder',
    pattern: 'qoder://aicoding.aicoding-deeplink/chat?text={P}&mode=agent',
    hint: 'qoder://',
  },
];

const ROTATING_EXAMPLES = [
  '把《强化学习第3章.pdf》整理为精读卡与核心公式挖空卡',
  '读取当前目录 README.md，拆出概念定义挖空闪卡并校验格式',
  '把《操作系统》进程调度与死锁笔记做成可直接导入 DMplan 的 .md',
  '将这篇论文的方法与消融实验提炼成 15 张带提示词的挖空卡',
  '整理考研政治马原高频易错点，按章节输出精读 + 挖空卡片',
  '将计算机网络 TCP 拥塞控制讲义转为含 KaTeX 公式的 DMplan 卡片包',
];

const BrandGlyph: React.FC<{ id: BrandIconId; className?: string }> = ({
  id,
  className = 'size-4 shrink-0',
}) => {
  switch (id) {
    case 'ai-openai':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" />
        </svg>
      );
    case 'ai-claude':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" />
        </svg>
      );
    case 'ai-grok':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815" />
        </svg>
      );
    case 'ai-deepseek':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z" />
        </svg>
      );
    case 'ai-codex':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z"
          />
        </svg>
      );
    case 'ai-claudecode':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z"
          />
        </svg>
      );
    case 'ai-cursor':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z" />
        </svg>
      );
    case 'ai-devin':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M2.033 9.867l2.554 1.483a.589.589 0 00.592 0l2.554-1.483.01-.008a.608.608 0 00.11-.084l.013-.015a.631.631 0 00.076-.1c.003-.005.008-.01.01-.016a.558.558 0 00.052-.125l.007-.028a.611.611 0 00.019-.14V7.868c0-.572.307-1.105.8-1.392a1.595 1.595 0 011.598 0l1.277.742a.54.54 0 00.129.053l.028.01c.044.01.088.015.133.016h.006l.013-.002a.587.587 0 00.27-.074l.011-.004 2.554-1.483a.596.596 0 00.297-.516V2.253a.595.595 0 00-.297-.516L12.293.257a.587.587 0 00-.591 0L9.148 1.737l-.01.01a.609.609 0 00-.109.083l-.014.015a.632.632 0 00-.076.1c-.003.005-.008.01-.01.016a.57.57 0 00-.052.124l-.007.028a.612.612 0 00-.018.14v1.483c0 .572-.307 1.105-.8 1.393a1.597 1.597 0 01-1.599 0l-1.276-.742a.603.603 0 00-.13-.053l-.028-.008a.658.658 0 00-.133-.018h-.02a.57.57 0 00-.269.074c-.003.002-.008.002-.012.005L2.033 5.872a.596.596 0 00-.297.515v2.966c0 .213.113.41.297.515z" />
          <path d="M15.943 10.607a1.596 1.596 0 011.599 0l1.276.74c.041.025.085.04.13.055l.028.008c.043.01.088.016.133.018h.005c.005 0 .01-.002.014-.003a.474.474 0 00.122-.016l.021-.005a.616.616 0 00.126-.052c.004-.002.009-.002.013-.005l2.554-1.482a.597.597 0 00.297-.516V6.383a.596.596 0 00-.297-.515l-2.552-1.483a.587.587 0 00-.592 0l-2.553 1.482-.011.008a.61.61 0 00-.108.084l-.014.016a.637.637 0 00-.076.1c-.003.005-.008.01-.01.016a.57.57 0 00-.052.124l-.007.029a.612.612 0 00-.018.14v1.482c0 .572-.307 1.105-.8 1.393a1.597 1.597 0 01-1.599 0l-1.276-.742a.584.584 0 00-.13-.053l-.028-.008a.62.62 0 00-.133-.018h-.02a.587.587 0 00-.269.074l-.012.004L9.15 10a.596.596 0 00-.296.516v2.966c0 .212.112.409.296.515l2.554 1.483s.008.002.012.005c.04.022.082.04.126.052l.02.004a.57.57 0 00.123.017l.014.002h.006c.054 0 .108-.01.16-.025a.587.587 0 00.13-.054l1.277-.741a1.597 1.597 0 012.398 1.392v1.482c0 .049.007.095.019.14l.007.028a.619.619 0 00.051.125c.004.006.008.01.01.016a.6.6 0 00.076.1l.014.015c.033.032.069.06.108.084.004.002.006.006.011.008l2.554 1.483a.59.59 0 00.593 0l2.554-1.483a.597.597 0 00.296-.516v-2.965a.595.595 0 00-.296-.516l-2.554-1.483s-.008-.002-.012-.005a.54.54 0 00-.126-.051c-.007-.003-.013-.003-.02-.005a.635.635 0 00-.125-.017h-.018a.557.557 0 00-.16.026.588.588 0 00-.13.053l-1.276.742a1.595 1.595 0 01-1.598 0 1.615 1.615 0 010-2.785l-.005-.001z" />
          <path d="M14.848 18.265l-2.554-1.482-.012-.005a.526.526 0 00-.126-.052c-.007-.002-.014-.002-.02-.005a.64.64 0 00-.124-.017h-.02a.56.56 0 00-.16.026.588.588 0 00-.13.053l-1.276.742a1.594 1.594 0 01-1.598 0c-.493-.286-.8-.82-.8-1.393V14.65a.563.563 0 00-.018-.14l-.008-.028a.604.604 0 00-.051-.124l-.01-.017a.603.603 0 00-.076-.1l-.014-.015a.596.596 0 00-.109-.084c-.003-.002-.005-.006-.01-.008L5.178 12.65a.587.587 0 00-.591 0l-2.554 1.483a.596.596 0 00-.297.516v2.965c0 .213.113.41.297.516l2.554 1.483.012.004a.618.618 0 00.267.074l.016.002h.007a.55.55 0 00.16-.026.584.584 0 00.129-.053l1.277-.742a1.597 1.597 0 012.398 1.393v1.482c0 .05.007.095.019.14l.007.028c.013.044.03.085.051.125l.01.016c.022.036.047.07.076.1l.014.015c.032.032.069.06.109.084l.01.008 2.554 1.483a.587.587 0 00.593 0l2.554-1.483a.596.596 0 00.296-.515v-2.966a.596.596 0 00-.296-.516h-.002z" />
        </svg>
      );
    case 'ai-githubcopilot':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M19.245 5.364c1.322 1.36 1.877 3.216 2.11 5.817.622 0 1.2.135 1.592.654l.73.964c.21.278.323.61.323.955v2.62c0 .339-.173.669-.453.868C20.239 19.602 16.157 21.5 12 21.5c-4.6 0-9.205-2.583-11.547-4.258-.28-.2-.452-.53-.453-.868v-2.62c0-.345.113-.679.321-.956l.73-.963c.392-.517.974-.654 1.593-.654l.029-.297c.25-2.446.81-4.213 2.082-5.52 2.461-2.54 5.71-2.851 7.146-2.864h.198c1.436.013 4.685.323 7.146 2.864zm-7.244 4.328c-.284 0-.613.016-.962.05-.123.447-.305.85-.57 1.108-1.05 1.023-2.316 1.18-2.994 1.18-.638 0-1.306-.13-1.851-.464-.516.165-1.012.403-1.044.996a65.882 65.882 0 00-.063 2.884l-.002.48c-.002.563-.005 1.126-.013 1.69.002.326.204.63.51.765 2.482 1.102 4.83 1.657 6.99 1.657 2.156 0 4.504-.555 6.985-1.657a.854.854 0 00.51-.766c.03-1.682.006-3.372-.076-5.053-.031-.596-.528-.83-1.046-.996-.546.333-1.212.464-1.85.464-.677 0-1.942-.157-2.993-1.18-.266-.258-.447-.661-.57-1.108-.32-.032-.64-.049-.96-.05zm-2.525 4.013c.539 0 .976.426.976.95v1.753c0 .525-.437.95-.976.95a.964.964 0 01-.976-.95v-1.752c0-.525.437-.951.976-.951zm5 0c.539 0 .976.426.976.95v1.753c0 .525-.437.95-.976.95a.964.964 0 01-.976-.95v-1.752c0-.525.437-.951.976-.951zM7.635 5.087c-1.05.102-1.935.438-2.385.906-.975 1.037-.765 3.668-.21 4.224.405.394 1.17.657 1.995.657h.09c.649-.013 1.785-.176 2.73-1.11.435-.41.705-1.433.675-2.47-.03-.834-.27-1.52-.63-1.813-.39-.336-1.275-.482-2.265-.394zm6.465.394c-.36.292-.6.98-.63 1.813-.03 1.037.24 2.06.675 2.47.968.957 2.136 1.104 2.776 1.11h.044c.825 0 1.59-.263 1.995-.657.555-.556.765-3.187-.21-4.224-.45-.468-1.335-.804-2.385-.906-.99-.088-1.875.058-2.265.394zM12 7.615c-.24 0-.525.015-.84.044.03.16.045.336.06.526l-.001.159a2.94 2.94 0 01-.014.25c.225-.022.425-.027.612-.028h.366c.187 0 .387.006.612.028-.015-.146-.015-.277-.015-.409.015-.19.03-.365.06-.526a9.29 9.29 0 00-.84-.044z" />
        </svg>
      );
    case 'ai-opencode':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M16 6H8v12h8V6zm4 16H4V2h16v20z" />
        </svg>
      );
    case 'ai-qoder':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path
            d="M23.376 14.458v-4.056c0-2.304-1.003-4.154-2.748-5.075L11.612.574l-.046.086-.045.086c1.68.886 2.644 2.673 2.644 4.902v4.056c0 4.55-3.33 8.1-7.82 8.79l-.671-.351.486.486h.016l8.995 4.742c2.18.78 4.49.33 6.225-.945l1.98.902a1.748 1.748 0 002.472-1.59v-7.33l.004.004z"
            opacity="0.5"
          />
          <path d="M11.617.576C8.1-.95 3.16.92 1.15 4.8.4 6.25 0 7.9 0 9.564v4.056c0 2.38 1.07 4.2 2.73 5.05l9.015 4.753c-1.656-.874-2.728-2.685-2.73-5.051v-4.056c0-4.9 4.02-9.65 9.01-10.22L11.617.576z" />
        </svg>
      );
    case 'ai-mcp':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
          <path d="M15.688 2.343a2.588 2.588 0 00-3.61 0l-9.626 9.44a.863.863 0 01-1.203 0 .823.823 0 010-1.18l9.626-9.44a4.313 4.313 0 016.016 0 4.116 4.116 0 011.204 3.54 4.3 4.3 0 013.609 1.18l.05.05a4.115 4.115 0 010 5.9l-8.706 8.537a.274.274 0 000 .393l1.788 1.754a.823.823 0 010 1.18.863.863 0 01-1.203 0l-1.788-1.753a1.92 1.92 0 010-2.754l8.706-8.538a2.47 2.47 0 000-3.54l-.05-.049a2.588 2.588 0 00-3.607-.003l-7.172 7.034-.002.002-.098.097a.863.863 0 01-1.204 0 .823.823 0 010-1.18l7.273-7.133a2.47 2.47 0 00-.003-3.537z" />
          <path d="M14.485 4.703a.823.823 0 000-1.18.863.863 0 00-1.204 0l-7.119 6.982a4.115 4.115 0 000 5.9 4.314 4.314 0 006.016 0l7.12-6.982a.823.823 0 000-1.18.863.863 0 00-1.204 0l-7.119 6.982a2.588 2.588 0 01-3.61 0 2.47 2.47 0 010-3.54l7.12-6.982z" />
        </svg>
      );
  }
};

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function buildAgentOrganizePrompt(materialHint: string): string {
  const cleaned = materialHint.trim();
  if (!cleaned) {
    return `阅读 ${DMPLAN_SKILL_RAW_URL} 并严格遵循其中的 DMplan 制卡规范，将以下学习资料整理为可直接批量导入 DMplan 的 .md 卡片文件：\n<替换为你的本地笔记路径、文章链接或直接粘贴资料内容>`;
  }
  return `阅读 ${DMPLAN_SKILL_RAW_URL} 并严格遵循其中的 DMplan 制卡规范，按以下要求整理为可直接批量导入 DMplan 的 .md 卡片文件：\n${cleaned}`;
}

export function buildAiTargetHref(pattern: string, prompt: string): string {
  return pattern.replace('{P}', encodeURIComponent(prompt));
}

interface AgentOrganizePanelProps {
  onLoadSampleToImport: (sampleMarkdown: string, fileName: string) => void;
  onGoToImport: () => void;
  onNotify?: (message: string) => void;
}

export const AgentOrganizePanel: React.FC<AgentOrganizePanelProps> = ({
  onLoadSampleToImport,
  onGoToImport,
  onNotify,
}) => {
  const [launcherTab, setLauncherTab] = useState<'web' | 'agent'>('agent');
  const [launcherDir, setLauncherDir] = useState<'left' | 'right'>('right');
  const [hasSwitchedLauncher, setHasSwitchedLauncher] = useState(false);
  const [materialInput, setMaterialInput] = useState('');
  const [rotatorIdx, setRotatorIdx] = useState(0);
  const [copiedKey, setCopiedKey] = useState<'prompt' | 'skill' | null>(null);
  const [skillDialogOpen, setSkillDialogOpen] = useState(false);
  const [skillDialogTab, setSkillDialogTab] = useState<'skill' | 'spec' | 'guide'>('skill');
  const copyTimerRef = useRef<number | null>(null);
  const panelMeasureRef = useRef<HTMLDivElement | null>(null);
  const [panelHeight, setPanelHeight] = useState<number | null>(null);

  const switchLauncherTab = (next: 'web' | 'agent') => {
    if (next === launcherTab) return;
    setLauncherDir(next === 'agent' ? 'right' : 'left');
    setHasSwitchedLauncher(true);
    setLauncherTab(next);
  };

  // Smooth height interpolation when switching between 4 Web AI items and 8 Agent items
  useLayoutEffect(() => {
    const el = panelMeasureRef.current;
    if (!el) return;
    const sync = () => {
      const h = el.offsetHeight;
      if (h > 0) setPanelHeight(h);
    };
    sync();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(sync);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [launcherTab]);

  // Subtle rotating placeholder prompt when input is empty (mirroring McpExample.astro)
  useEffect(() => {
    if (materialInput.trim()) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) return;

    const timer = window.setInterval(() => {
      setRotatorIdx((prev) => (prev + 1) % ROTATING_EXAMPLES.length);
    }, 2600);
    return () => window.clearInterval(timer);
  }, [materialInput]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const promptText = useMemo(
    () => buildAgentOrganizePrompt(materialInput),
    [materialInput]
  );

  const offlineFullPrompt = useMemo(() => {
    const cleaned = materialInput.trim();
    return cleaned
      ? `${skillMdRaw.trim()}\n\n---\n\n请严格按上述 DMplan Skill 规范整理以下学习资料并输出可直接导入的 .md 文件：\n\n${cleaned}`
      : skillMdRaw.trim();
  }, [materialInput]);

  const markCopied = (key: 'prompt' | 'skill') => {
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleCopyPrompt = async () => {
    await copyTextSafe(promptText);
    markCopied('prompt');
    onNotify?.('已复制 Agent 制卡提示词，可直接粘贴到任意 AI / Agent');
  };

  const handleCopyFullSkill = async () => {
    await copyTextSafe(offlineFullPrompt);
    markCopied('skill');
    onNotify?.('已复制完整离线 SKILL.md（无需联网读取 GitHub）');
  };

  const handleExportSkill = async () => {
    const desktopAPI = getDesktopAPI();
    if (desktopAPI?.exportFile) {
      try {
        const res = await desktopAPI.exportFile({
          title: '导出 DMplan AI 制卡 Skill (SKILL.md)',
          defaultName: 'SKILL.md',
          content: skillMdRaw,
          filters: [{ name: 'Markdown Skill', extensions: ['md'] }],
        });
        if (!res.canceled) {
          onNotify?.(`已导出 SKILL.md 至 ${res.filePath}`);
        }
      } catch {
        onNotify?.('导出 SKILL.md 失败，请检查目标目录写入权限');
      }
      return;
    }
    const blob = new Blob([skillMdRaw], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'SKILL.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify?.('已开始下载 SKILL.md');
  };

  const handleLaunchTarget = async (target: AiLaunchTarget) => {
    const href = buildAiTargetHref(target.pattern, promptText);
    await copyTextSafe(promptText);
    try {
      await openExternalLink(href);
      onNotify?.(`已唤起「${target.label.replace(/^在\s*|\s*打开$/g, '')}」，提示词也已复制到剪贴板`);
    } catch {
      onNotify?.('协议唤起失败，提示词已自动复制到剪贴板，请直接粘贴发送');
    }
  };

  const handleLauncherTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      switchLauncherTab(launcherTab === 'web' ? 'agent' : 'web');
    }
  };

  const activeTargets = launcherTab === 'web' ? AI_WEB_TARGETS : AI_AGENT_TARGETS;

  return (
    <div data-testid="agent-organize-panel" className="flex flex-col gap-5">
      {/* Main 2-Column Interactive Workspace: Left Composer (McpExample style) + Right Split Launcher (PageTitle style) */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.92fr)]">
        {/* Left: Chat Composer Preview + Prompt Customization */}
        <Card className="overflow-hidden border-primary/25 bg-gradient-to-br from-primary/[0.06] via-card to-card">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="soft" className="gap-1.5">
                <Bot className="size-3.5" />
                <span>Agent 快速整理 · 自动生成可导入 .md</span>
              </Badge>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={handleCopyPrompt}
                data-testid="agent-copy-prompt-btn"
              >
                {copiedKey === 'prompt' ? <Check className="size-3.5 text-primary" /> : <Copy className="size-3.5" />}
                <span>{copiedKey === 'prompt' ? '已复制' : '复制提示词'}</span>
              </Button>
            </div>
            <CardTitle className="pt-1 text-lg font-extrabold tracking-tight">
              让 AI Agent 读取 DMplan Skill，一键把资料整理成记忆卡片
            </CardTitle>
            <CardDescription className="leading-relaxed">
              先选择右侧常用 AI 或本地 Agent 一键唤起（自动带入 Skill 链接与提示词），生成 `.md` 后直接回到「批量导入」一键入库。
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-col gap-4">
            {/* McpExample-inspired Interactive Chat Composer Box */}
            <div className="rounded-2xl border bg-card p-4 shadow-sm">
              <div className="mb-2.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground/80">
                  发送给 Agent 的标准首行（Skill 规范入口）
                </span>
                <span className="font-mono text-[11px] text-primary">docs/skills/dmplan-card-maker</span>
              </div>

              <div className="rounded-xl border border-dashed border-primary/35 bg-subtle/75 px-3 py-2 font-mono text-xs leading-relaxed break-all text-foreground">
                阅读 {DMPLAN_SKILL_RAW_URL} 并严格遵循其中的 DMplan 制卡规范
              </div>

              <div className="mt-3">
                <Textarea
                  id="agent-material-input"
                  data-testid="agent-material-input"
                  className="textarea-field min-h-[84px] resize-none bg-transparent text-sm leading-relaxed"
                  placeholder={`选填：输入你的资料主题、本地文件路径、链接或直接粘贴资料摘录…\n例如：${ROTATING_EXAMPLES[rotatorIdx]}`}
                  value={materialInput}
                  onChange={(e) => setMaterialInput(e.target.value)}
                />
              </div>

              {/* Rotating Example Quick-Fill Chips */}
              <div className="mt-2.5 flex items-center gap-2 overflow-hidden text-xs text-muted-foreground">
                <Sparkles className="size-3.5 shrink-0 text-primary" />
                <button
                  type="button"
                  onClick={() => setMaterialInput(ROTATING_EXAMPLES[rotatorIdx])}
                  className="truncate text-left transition-colors hover:text-primary"
                  title="点击填入此示例需求"
                >
                  示例：{ROTATING_EXAMPLES[rotatorIdx]}（点击填入）
                </button>
              </div>

              {/* Composer Footer Bar */}
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Paperclip className="size-3.5" />
                  <span>支持附带 PDF / 笔记 / 代码目录 / 网页链接</span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border bg-subtle px-2.5 py-1 text-[11px] font-semibold text-foreground">
                    <BrandGlyph id="ai-mcp" className="size-3.5 text-primary" />
                    <span>DMplan Skill</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyPrompt}
                    title="复制提示词"
                    className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm transition-transform hover:scale-105 active:scale-95"
                  >
                    {copiedKey === 'prompt' ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Send className="size-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Offline Skill & Closed-Loop Action Row */}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyFullSkill}
                data-testid="agent-copy-full-skill-btn"
              >
                {copiedKey === 'skill' ? <Check className="size-3.5 text-primary" /> : <FileCode2 className="size-3.5" />}
                <span>{copiedKey === 'skill' ? '已复制完整 Skill' : '复制完整离线 SKILL.md'}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportSkill}
                data-testid="agent-export-skill-btn"
              >
                <Download className="size-3.5" />
                <span>导出 SKILL.md</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSkillDialogTab('skill');
                  setSkillDialogOpen(true);
                }}
                data-testid="agent-preview-skill-btn"
              >
                <FileText className="size-3.5" />
                <span>查看 Skill 原文与配置</span>
              </Button>
            </div>

            {/* Quick Closed-Loop Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-dashed bg-subtle/65 px-3.5 py-2.5 text-xs">
              <span className="text-muted-foreground">
                想先看 Skill 生成的 `.md` 长什么样，或已经整理好了？
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-testid="agent-load-sample-btn"
                  onClick={() =>
                    onLoadSampleToImport(samplePackRaw, 'sample-study-pack.md')
                  }
                >
                  <Sparkles className="size-3.5 text-primary" />
                  <span>载入示范 .md 体验导入</span>
                </Button>
                <Button
                  type="button"
                  size="xs"
                  data-testid="agent-goto-import-btn"
                  onClick={onGoToImport}
                >
                  <span>去批量导入 .md</span>
                  <ArrowRight className="size-3.5" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Right: HXCN_Astro_BrushUp PageTitle.astro Style Dual-Tab Launcher */}
        <Card className="gap-4 py-5">
          <CardHeader className="px-5 pb-0">
            <CardTitle className="text-[15.5px] font-bold">
              一键在 AI / 本地 Agent 中打开
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              点击任意入口会自动带上制卡提示词并同步复制到剪贴板，支持网页对话与本地协议深链。
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-col gap-3 px-5">
            {/* Silky GPU Sliding Glider 2-Tab Switch (matching Sidebar ease-smooth motion) */}
            <div
              role="tablist"
              aria-label="AI 与 Agent 打开方式"
              className="relative grid grid-cols-2 rounded-xl bg-muted/90 p-1 select-none"
            >
              <span
                aria-hidden="true"
                data-testid="agent-launcher-glider"
                className="pointer-events-none absolute top-1 bottom-1 left-1 z-0 w-[calc(50%-4px)] rounded-lg bg-background shadow-sm ring-1 ring-border/50 transition-transform duration-[380ms] ease-smooth will-change-transform"
                style={{
                  transform: launcherTab === 'web' ? 'translateX(0%)' : 'translateX(100%)',
                }}
              />
              <button
                type="button"
                role="tab"
                id="dmplan-ai-tab-web"
                data-ai-launcher-tab="web"
                aria-selected={launcherTab === 'web'}
                aria-controls="dmplan-ai-panel-web"
                tabIndex={launcherTab === 'web' ? 0 : -1}
                onClick={() => switchLauncherTab('web')}
                onKeyDown={handleLauncherTabKeyDown}
                className={cn(
                  'relative z-10 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-[color,transform] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                  launcherTab === 'web'
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                在 AI 中打开（{AI_WEB_TARGETS.length}）
              </button>
              <button
                type="button"
                role="tab"
                id="dmplan-ai-tab-agent"
                data-ai-launcher-tab="agent"
                aria-selected={launcherTab === 'agent'}
                aria-controls="dmplan-ai-panel-agent"
                tabIndex={launcherTab === 'agent' ? 0 : -1}
                onClick={() => switchLauncherTab('agent')}
                onKeyDown={handleLauncherTabKeyDown}
                className={cn(
                  'relative z-10 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-[color,transform] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
                  launcherTab === 'agent'
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                在 Agent 中打开（{AI_AGENT_TARGETS.length}）
              </button>
            </div>

            {/* Smooth Height-Animated Directional Panel */}
            <div
              className="overflow-hidden transition-[height] duration-[360ms] ease-smooth"
              style={panelHeight !== null ? { height: panelHeight } : undefined}
            >
              <div ref={panelMeasureRef}>
                <div
                  key={launcherTab}
                  role="tabpanel"
                  id={launcherTab === 'web' ? 'dmplan-ai-panel-web' : 'dmplan-ai-panel-agent'}
                  aria-labelledby={launcherTab === 'web' ? 'dmplan-ai-tab-web' : 'dmplan-ai-tab-agent'}
                  className={cn(
                    'flex flex-col gap-1',
                    hasSwitchedLauncher &&
                      (launcherDir === 'right'
                        ? 'agent-panel-from-right'
                        : 'agent-panel-from-left')
                  )}
                >
                  {activeTargets.map((target, idx) => {
                    const resolvedHref = buildAiTargetHref(target.pattern, promptText);
                    return (
                      <button
                        key={target.id}
                        type="button"
                        data-agent-target={target.id}
                        data-agent-href={resolvedHref}
                        onClick={() => handleLaunchTarget(target)}
                        style={
                          hasSwitchedLauncher
                            ? { animationDelay: `${idx * 22}ms` }
                            : undefined
                        }
                        className={cn(
                          'group flex w-full items-center justify-between gap-2.5 rounded-lg border border-transparent px-3 py-2 text-left text-[13px] font-medium text-foreground transition-[background-color,border-color,color,transform] duration-150 hover:translate-x-0.5 hover:border-border hover:bg-accent/70 active:scale-[0.985]',
                          hasSwitchedLauncher && 'agent-row-enter'
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <BrandGlyph
                            id={target.icon}
                            className="size-4 shrink-0 text-muted-foreground transition-[color,transform] duration-200 ease-spring group-hover:scale-110 group-hover:text-primary"
                          />
                          <span className="truncate">{target.label}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground/80">
                          <span>{target.hint}</span>
                          <ExternalLink className="size-3 opacity-60 transition-[opacity,transform] duration-150 group-hover:translate-x-0.5 group-hover:opacity-100" />
                        </span>
                      </button>
                    );
                  })}

                  {/* Bottom Fallback Entry (mirroring "没有你的 Agent？用 MCP") */}
                  <div className="mt-1 border-t pt-1.5">
                    <button
                      type="button"
                      data-testid="agent-fallback-skill-btn"
                      onClick={() => {
                        setSkillDialogTab('guide');
                        setSkillDialogOpen(true);
                      }}
                      className="group flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium text-muted-foreground transition-[background-color,color,transform] duration-150 hover:translate-x-0.5 hover:bg-accent/70 hover:text-foreground active:scale-[0.985]"
                    >
                      <span className="flex items-center gap-2.5">
                        <BrandGlyph
                          id="ai-mcp"
                          className="size-4 shrink-0 text-primary transition-transform duration-200 ease-spring group-hover:scale-110"
                        />
                        <span>没有你的 Agent？安装本地 SKILL.md</span>
                      </span>
                      <ArrowRight className="size-3.5 opacity-60 transition-[opacity,transform] duration-150 group-hover:translate-x-0.5 group-hover:opacity-100" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Built-in Skill & Setup Reference Dialog */}
      <Dialog open={skillDialogOpen} onOpenChange={setSkillDialogOpen}>
        <DialogContent className="sm:max-w-[740px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
              <Bot className="size-4 text-primary" />
              <span>DMplan Agent 制卡技能（dmplan-card-maker）</span>
            </DialogTitle>
            <DialogDescription>
              直接内嵌自仓库 <code>docs/skills/dmplan-card-maker/</code>，离线可用。可复制全文给任意模型，或导出放入 Agent 技能目录。
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex gap-1 rounded-lg bg-muted p-1">
              {(
                [
                  { id: 'skill', label: 'SKILL.md' },
                  { id: 'spec', label: '导入语法规范' },
                  { id: 'guide', label: 'Agent 目录配置' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSkillDialogTab(t.id)}
                  className={cn(
                    'rounded-md px-3 py-1 text-xs font-semibold transition-colors',
                    skillDialogTab === t.id
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <Button type="button" size="xs" variant="outline" onClick={handleCopyFullSkill}>
                <Copy className="size-3.5" />
                <span>复制 SKILL.md</span>
              </Button>
              <Button type="button" size="xs" onClick={handleExportSkill}>
                <Download className="size-3.5" />
                <span>导出 SKILL.md</span>
              </Button>
            </div>
          </div>

          {skillDialogTab === 'guide' ? (
            <div className="max-h-[55vh] space-y-3 overflow-y-auto rounded-xl border bg-subtle/60 p-4 text-xs leading-relaxed">
              <div className="font-bold text-foreground">
                1. 直接通过 Raw 链接（适用于 Antigravity / Cursor / Claude / Codex 等可联网 Agent）
              </div>
              <pre className="overflow-x-auto rounded-lg border bg-card p-3 font-mono text-[11.5px] whitespace-pre-wrap">
                {`阅读 ${DMPLAN_SKILL_RAW_URL} 并按规范把我的资料整理为可直接导入 DMplan 的 .md 文件`}
              </pre>

              <div className="font-bold text-foreground">
                2. 永久安装到本机 Agent 技能目录（自动触发）
              </div>
              <p className="text-muted-foreground">
                点击右上角「导出 SKILL.md」，或从仓库 <code>docs/skills/dmplan-card-maker/</code> 复制整个目录至以下任意位置：
              </p>
              <ul className="list-disc space-y-1.5 pl-4 font-mono text-[11.5px] text-foreground/90">
                <li>Antigravity 全局：~/.gemini/config/skills/dmplan-card-maker/SKILL.md</li>
                <li>项目级通用（Antigravity / Codex / Cursor）：.agents/skills/dmplan-card-maker/SKILL.md</li>
                <li>Claude Code 全局：~/.claude/skills/dmplan-card-maker/SKILL.md</li>
                <li>Cursor 全局：~/.cursor/skills/dmplan-card-maker/SKILL.md</li>
              </ul>

              <div className="font-bold text-foreground">
                3. 无法联网的网页/本地模型
              </div>
              <p className="text-muted-foreground">
                直接点击「复制完整离线 SKILL.md」，连同你的学习笔记一起粘贴发送，将模型输出的 Markdown 保存或粘贴至 DMplan 的「批量导入」即可。
              </p>
            </div>
          ) : (
            <pre className="max-h-[55vh] overflow-y-auto rounded-xl border bg-subtle/60 p-4 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-foreground/90">
              {skillDialogTab === 'skill' ? skillMdRaw : importSpecRaw}
            </pre>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
