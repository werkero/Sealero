import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import { Button } from '../components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs'

/**
 * MCP tutorial page (SD §5.3). Pure display page: how to connect an AI LLM
 * to this Sealero instance over MCP. The server URL is derived from the
 * current origin so self-hosted instances show their own address.
 */
export function McpPage() {
  const { t } = useTranslation(['vault'])
  const mcpUrl = `${window.location.origin}/mcp`
  const [copiedId, setCopiedId] = useState<string | null>(null)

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

  const tools = [
    { name: 'search_vault_items', desc: t('vault:mcp.toolSearchDesc') },
    { name: 'get_vault_item', desc: t('vault:mcp.toolGetDesc') },
    { name: 'create_vault_item', desc: t('vault:mcp.toolCreateDesc') },
  ]

  const copyButton = (id: string, value: string) => (
    <Button variant="outline" size="sm" type="button" onClick={() => void copy(id, value)}>
      {copiedId === id ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      {copiedId === id ? t('vault:mcp.copied') : t('vault:mcp.copy')}
    </Button>
  )

  const codeBlock = (id: string, value: string) => (
    <div className="grid gap-2">
      <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-sm"><code>{value}</code></pre>
      <div>{copyButton(id, value)}</div>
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

  const editorSection = (title: string, id: string, value: string, step: string) => (
    <div className="grid gap-2 pt-2">
      <p className="text-sm font-semibold">{title}</p>
      {codeBlock(id, value)}
      {steps([step])}
    </div>
  )

  return (
    <div className="w-full space-y-6 p-8 max-[760px]:p-4">
      <div className="grid gap-2">
        <h1 className="text-xl font-semibold">{t('vault:mcp.introTitle')}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">{t('vault:mcp.introBody')}</p>
      </div>

      <div className="grid gap-2">
        <p className="text-sm font-semibold">{t('vault:mcp.urlTitle')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-lg bg-muted px-3 py-2 font-mono text-sm">{mcpUrl}</code>
          {copyButton('url', mcpUrl)}
        </div>
      </div>

      <div className="grid gap-2">
        <p className="text-sm font-semibold">{t('vault:mcp.promptTitle')}</p>
        <p className="text-sm text-muted-foreground">{t('vault:mcp.promptDesc')}</p>
        <div className="grid gap-2">
          <pre className="rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap break-words"><code>{agentPrompt}</code></pre>
          <div>{copyButton('prompt', agentPrompt)}</div>
        </div>
      </div>

      <div className="grid gap-2">
        <p className="text-sm font-semibold">{t('vault:mcp.connectTitle')}</p>
        <Tabs defaultValue="cli">
          <TabsList className="h-auto flex-wrap">
            <TabsTrigger value="cli">{t('vault:mcp.cliTitle')}</TabsTrigger>
            <TabsTrigger value="desktop">{t('vault:mcp.desktopTitle')}</TabsTrigger>
            <TabsTrigger value="chatgpt">{t('vault:mcp.chatgptTitle')}</TabsTrigger>
            <TabsTrigger value="gemini">{t('vault:mcp.geminiTitle')}</TabsTrigger>
            <TabsTrigger value="editors">{t('vault:mcp.editorsTitle')}</TabsTrigger>
            <TabsTrigger value="generic">{t('vault:mcp.genericTitle')}</TabsTrigger>
          </TabsList>
          <TabsContent value="cli" className="grid gap-3 pt-1">
            {steps([t('vault:mcp.cliDesc'), t('vault:mcp.cliStep2')])}
            {codeBlock('cli', cliCommand)}
          </TabsContent>
          <TabsContent value="desktop" className="grid gap-3 pt-1">
            {steps([t('vault:mcp.desktopStep1'), t('vault:mcp.desktopStep2')])}
            {codeBlock('desktop', desktopConfig)}
          </TabsContent>
          <TabsContent value="chatgpt" className="grid gap-3 pt-1">
            {steps([t('vault:mcp.chatgptStep1'), t('vault:mcp.chatgptStep2'), t('vault:mcp.chatgptStep3')])}
            {codeBlock('chatgpt', mcpUrl)}
            {note(t('vault:mcp.chatgptNote'))}
          </TabsContent>
          <TabsContent value="gemini" className="grid gap-3 pt-1">
            {steps([t('vault:mcp.geminiCliStep1'), t('vault:mcp.geminiCliStep2')])}
            {codeBlock('gemini-cli', geminiCommand)}
            <p className="text-sm text-muted-foreground">{t('vault:mcp.geminiConfigLabel')}</p>
            {codeBlock('gemini-config', geminiConfig)}
            <p className="text-sm font-semibold pt-2">{t('vault:mcp.geminiWebTitle')}</p>
            {steps([t('vault:mcp.geminiWebStep1')])}
            {note(t('vault:mcp.geminiWebNote'))}
            {note(t('vault:mcp.geminiCodeAssistNote'))}
          </TabsContent>
          <TabsContent value="editors" className="grid gap-3 pt-1">
            {note(t('vault:mcp.editorsNote'))}
            {editorSection(t('vault:mcp.cursorTitle'), 'cursor', cursorConfig, t('vault:mcp.cursorStep1'))}
            {editorSection(t('vault:mcp.vscodeTitle'), 'vscode', vscodeConfig, t('vault:mcp.vscodeStep1'))}
            {editorSection(t('vault:mcp.codexTitle'), 'codex', codexCommand, t('vault:mcp.codexStep1'))}
            {editorSection(t('vault:mcp.windsurfTitle'), 'windsurf', windsurfConfig, t('vault:mcp.windsurfStep1'))}
            {editorSection(t('vault:mcp.zedTitle'), 'zed', zedConfig, t('vault:mcp.zedStep1'))}
          </TabsContent>
          <TabsContent value="generic" className="grid gap-3 pt-1">
            {steps([t('vault:mcp.genericDesc'), t('vault:mcp.genericStep2')])}
            {codeBlock('generic', mcpUrl)}
          </TabsContent>
        </Tabs>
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
