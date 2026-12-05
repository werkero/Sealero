import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, Copy } from 'lucide-react'
import { Button } from '../components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs'

/**
 * MCP tutorial page (SD §5.3). Pure display page: how to connect an AI LLM
 * to this Sealero instance over MCP. The server URL is derived from the
 * current origin so self-hosted instances show their own address.
 *
 * Layout follows the Simular box Set up page: single column, generous
 * whitespace, one bordered container, labeled code blocks with Copy.
 * The agent prompt is the hero (the AI installs itself); the per-client
 * manual configs live in a collapsed "manual setup" section.
 */
export function McpPage() {
  const { t } = useTranslation(['vault'])
  const mcpUrl = `${window.location.origin}/mcp`
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [manualOpen, setManualOpen] = useState(false)

  const copy = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedId(id)
      window.setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 2000)
    } catch {
      // Clipboard unavailable (non-secure context); leave the button unchanged.
    }
  }

  const desktopConfig = JSON.stringify({ mcpServers: { sealero: { url: mcpUrl } } }, null, 2)
  const cliCommand = `claude mcp add --transport http sealero ${mcpUrl}`
  const geminiCommand = `gemini mcp add -s user --transport http sealero ${mcpUrl}`
  const geminiConfig = JSON.stringify({ mcpServers: { sealero: { httpUrl: mcpUrl } } }, null, 2)
  const cursorConfig = JSON.stringify({ mcpServers: { sealero: { url: mcpUrl } } }, null, 2)
  const vscodeConfig = JSON.stringify({ servers: { sealero: { type: 'http', url: mcpUrl } } }, null, 2)
  const codexCommand = `codex mcp add sealero --url ${mcpUrl}\ncodex mcp login sealero`
  const windsurfConfig = JSON.stringify({ mcpServers: { sealero: { serverUrl: mcpUrl } } }, null, 2)
  const zedConfig = JSON.stringify({ context_servers: { sealero: { url: mcpUrl } } }, null, 2)
  const agentPrompt = `Set up the Sealero MCP server for me. Add ${mcpUrl} as a remote MCP server named sealero, use OAuth sign-in, then confirm the Sealero tools are available and tell me in a sentence or two how to sign in.`
  const examplePrompt = t('vault:mcp.examplePrompt')

  const tools = [
    { name: 'search_vault_items', desc: t('vault:mcp.toolSearchDesc') },
    { name: 'get_vault_item', desc: t('vault:mcp.toolGetDesc') },
    { name: 'create_vault_item', desc: t('vault:mcp.toolCreateDesc') },
  ]

  const chipTriggerClass =
    'h-auto flex-none rounded-full border-input bg-background px-3.5 py-1.5 data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none dark:data-[state=active]:border-primary dark:data-[state=active]:bg-primary dark:data-[state=active]:text-primary-foreground'

  const copyIconButton = (id: string, value: string) => (
    <Button variant="ghost" size="sm" type="button" className="h-7 gap-1.5 px-2" onClick={() => void copy(id, value)}>
      {copiedId === id ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      {copiedId === id ? t('vault:mcp.copied') : t('vault:mcp.copy')}
    </Button>
  )

  const codeBlock = (id: string, value: string, label: string, wrap = false) => (
    <div className="rounded-lg border">
      <div className="flex items-center justify-between gap-2 px-4 pt-2">
        <span className="font-mono text-xs text-muted-foreground">{label}</span>
        {copyIconButton(id, value)}
      </div>
      <pre className={`px-4 pb-3.5 pt-1 font-mono text-sm ${wrap ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto'}`}><code>{value}</code></pre>
    </div>
  )

  const steps = (items: string[]) => (
    <ol className="grid list-decimal gap-1.5 pl-5 text-sm text-muted-foreground">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ol>
  )

  const note = (text: string) => (
    <p className="text-sm leading-relaxed text-muted-foreground">{text}</p>
  )

  const editorSection = (title: string, id: string, value: string, label: string, step: string) => (
    <div className="grid gap-2 pt-2">
      <p className="text-sm font-semibold">{title}</p>
      {codeBlock(id, value, label)}
      {steps([step])}
    </div>
  )

  return (
    <div className="w-full space-y-6 p-8 max-[760px]:p-4">
      <div className="grid gap-2">
        <h1 className="text-xl font-semibold">{t('vault:mcp.introTitle')}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">{t('vault:mcp.introBody')}</p>
      </div>

      <div className="grid gap-8 rounded-xl border p-6 sm:p-8">
        <div className="grid gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full border text-sm">1</span>
            <p className="text-base font-semibold">{t('vault:mcp.promptTitle')}</p>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">{t('vault:mcp.promptDesc')}</p>
          {codeBlock('prompt', agentPrompt, 'prompt', true)}
        </div>

        <div className="grid gap-2">
          <button
            type="button"
            onClick={() => setManualOpen((open) => !open)}
            aria-expanded={manualOpen}
            className="flex w-full items-center justify-between gap-3 text-left"
          >
            <span>
              <span className="block text-base font-semibold">{t('vault:mcp.manualTitle')}</span>
              <span className="block text-sm text-muted-foreground">{t('vault:mcp.manualDesc')}</span>
            </span>
            <ChevronDown className={`size-4 shrink-0 transition-transform ${manualOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {manualOpen && (
            <div className="grid gap-4 pt-3">
              <div className="grid gap-2">
                <p className="text-sm font-semibold">{t('vault:mcp.urlTitle')}</p>
                {codeBlock('url', mcpUrl, 'URL')}
              </div>
              <div className="grid gap-2">
                <p className="text-sm font-semibold">{t('vault:mcp.connectTitle')}</p>
                <Tabs defaultValue="cli">
                  <TabsList className="h-auto w-full flex-wrap gap-2 bg-transparent p-0">
                    <TabsTrigger value="cli" className={chipTriggerClass}>{t('vault:mcp.cliTitle')}</TabsTrigger>
                    <TabsTrigger value="desktop" className={chipTriggerClass}>{t('vault:mcp.desktopTitle')}</TabsTrigger>
                    <TabsTrigger value="chatgpt" className={chipTriggerClass}>{t('vault:mcp.chatgptTitle')}</TabsTrigger>
                    <TabsTrigger value="gemini" className={chipTriggerClass}>{t('vault:mcp.geminiTitle')}</TabsTrigger>
                    <TabsTrigger value="editors" className={chipTriggerClass}>{t('vault:mcp.editorsTitle')}</TabsTrigger>
                    <TabsTrigger value="generic" className={chipTriggerClass}>{t('vault:mcp.genericTitle')}</TabsTrigger>
                  </TabsList>
                  <TabsContent value="cli" className="grid gap-3 pt-1">
                    {steps([t('vault:mcp.cliDesc'), t('vault:mcp.cliStep2')])}
                    {codeBlock('cli', cliCommand, 'terminal')}
                  </TabsContent>
                  <TabsContent value="desktop" className="grid gap-3 pt-1">
                    {steps([t('vault:mcp.desktopStep1'), t('vault:mcp.desktopStep2')])}
                    {codeBlock('desktop', desktopConfig, 'JSON')}
                  </TabsContent>
                  <TabsContent value="chatgpt" className="grid gap-3 pt-1">
                    {steps([t('vault:mcp.chatgptStep1'), t('vault:mcp.chatgptStep2'), t('vault:mcp.chatgptStep3')])}
                    {codeBlock('chatgpt', mcpUrl, 'URL')}
                    {note(t('vault:mcp.chatgptNote'))}
                  </TabsContent>
                  <TabsContent value="gemini" className="grid gap-3 pt-1">
                    {steps([t('vault:mcp.geminiCliStep1'), t('vault:mcp.geminiCliStep2')])}
                    {codeBlock('gemini-cli', geminiCommand, 'terminal')}
                    <p className="text-sm text-muted-foreground">{t('vault:mcp.geminiConfigLabel')}</p>
                    {codeBlock('gemini-config', geminiConfig, 'JSON')}
                    <p className="text-sm font-semibold pt-2">{t('vault:mcp.geminiWebTitle')}</p>
                    {steps([t('vault:mcp.geminiWebStep1')])}
                    {note(t('vault:mcp.geminiWebNote'))}
                    {note(t('vault:mcp.geminiCodeAssistNote'))}
                  </TabsContent>
                  <TabsContent value="editors" className="grid gap-3 pt-1">
                    {note(t('vault:mcp.editorsNote'))}
                    {editorSection(t('vault:mcp.cursorTitle'), 'cursor', cursorConfig, 'JSON', t('vault:mcp.cursorStep1'))}
                    {editorSection(t('vault:mcp.vscodeTitle'), 'vscode', vscodeConfig, 'JSON', t('vault:mcp.vscodeStep1'))}
                    {editorSection(t('vault:mcp.codexTitle'), 'codex', codexCommand, 'terminal', t('vault:mcp.codexStep1'))}
                    {editorSection(t('vault:mcp.windsurfTitle'), 'windsurf', windsurfConfig, 'JSON', t('vault:mcp.windsurfStep1'))}
                    {editorSection(t('vault:mcp.zedTitle'), 'zed', zedConfig, 'JSON', t('vault:mcp.zedStep1'))}
                  </TabsContent>
                  <TabsContent value="generic" className="grid gap-3 pt-1">
                    {steps([t('vault:mcp.genericDesc'), t('vault:mcp.genericStep2')])}
                    {codeBlock('generic', mcpUrl, 'URL')}
                  </TabsContent>
                </Tabs>
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-3">
          <p className="text-base font-semibold">{t('vault:mcp.exampleTitle')}</p>
          {codeBlock('example', examplePrompt, 'prompt', true)}
        </div>
      </div>

      <div className="grid gap-2">
        <p className="text-sm font-semibold">{t('vault:mcp.toolsTitle')}</p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('vault:mcp.toolsHeadTool')}</TableHead>
              <TableHead>{t('vault:mcp.toolsHeadDesc')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tools.map((tool) => (
              <TableRow key={tool.name}>
                <TableCell><code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[13px]">{tool.name}</code></TableCell>
                <TableCell className="whitespace-normal text-muted-foreground">{tool.desc}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{t('vault:mcp.authTitle')}</span>
          {' — '}{t('vault:mcp.authBody')}
        </p>
        <p className="text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{t('vault:mcp.usageTitle')}</span>
          {' — '}{t('vault:mcp.usageBody')}
        </p>
      </div>
    </div>
  )
}
