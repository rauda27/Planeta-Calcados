'use client';

import React, { useEffect, useRef, useState } from 'react';
import type Anthropic from '@anthropic-ai/sdk';
import { Bot, Send, X, RotateCcw, Lock, Sparkles } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { runAssistantTool, TOOL_PROGRESS_LABELS } from '../../lib/assistenteTools';

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentBlock = Anthropic.Beta.BetaContentBlock;

const ENDPOINT = '/.netlify/functions/assistente';
const PASSWORD_KEY = 'planeta_assistente_senha';
const MAX_TOOL_ROUNDS = 8;

const SUGGESTIONS = [
  'Quais produtos estão com estoque baixo?',
  'Quanto vendemos hoje e em qual forma de pagamento?',
  'Tem tênis feminino no 37?',
  'Quais foram os mais vendidos este mês?',
];

class AssistantHttpError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Texto visível de uma mensagem (ignora tool_use, tool_result, thinking etc.). */
function visibleText(msg: MessageParam): string {
  if (typeof msg.content === 'string') return msg.content;
  return msg.content
    .map(b => (b.type === 'text' ? b.text : ''))
    .join('')
    .trim();
}

export const StoreAssistant: React.FC = () => {
  const { products, sales } = useStore();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<MessageParam[]>([]);
  const [input, setInput] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPassword(sessionStorage.getItem(PASSWORD_KEY) || '');
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, progress, error]);

  const callAssistant = async (conversation: MessageParam[]) => {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-assistente-senha': password },
      body: JSON.stringify({ messages: conversation }),
    });
    let data: any = null;
    try {
      data = await res.json();
    } catch {
      /* resposta sem JSON (ex.: função não publicada) */
    }
    if (!res.ok) {
      const fallback =
        res.status === 404
          ? 'Assistente não encontrado no servidor. Ele só funciona no site publicado no Netlify ou com "netlify dev".'
          : `Erro ${res.status} ao falar com o assistente.`;
      throw new AssistantHttpError(data?.erro || fallback, res.status);
    }
    return data as { content: ContentBlock[]; stop_reason: string | null };
  };

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || isBusy) return;

    const before = messages;
    let conversation: MessageParam[] = [...messages, { role: 'user', content: question }];
    setMessages(conversation);
    setInput('');
    setError('');
    setIsBusy(true);
    setProgress('Pensando...');

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const response = await callAssistant(conversation);
        // O conteúdo volta inteiro e sem alterações (inclui blocos de raciocínio).
        conversation = [...conversation, { role: 'assistant', content: response.content }];
        setMessages(conversation);

        if (response.stop_reason === 'refusal') {
          setError('O assistente não pôde responder essa pergunta. Tente reformular.');
          break;
        }
        if (response.stop_reason !== 'tool_use') break;

        const toolUses = response.content.filter(
          (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use',
        );
        setProgress(TOOL_PROGRESS_LABELS[toolUses[0]?.name] || 'Consultando dados da loja...');

        const results: Anthropic.Beta.BetaToolResultBlockParam[] = toolUses.map(tu => {
          const { content, isError } = runAssistantTool(tu.name, tu.input, { products, sales });
          return { type: 'tool_result', tool_use_id: tu.id, content, is_error: isError };
        });
        conversation = [...conversation, { role: 'user', content: results }];
        setMessages(conversation);
        setProgress('Pensando...');

        if (round === MAX_TOOL_ROUNDS - 1) {
          setError('A pergunta exigiu consultas demais. Tente algo mais específico.');
        }
      }
    } catch (err) {
      // Desfaz a pergunta para manter a conversa válida e devolve o texto ao campo.
      setMessages(before);
      setInput(question);
      if (err instanceof AssistantHttpError && err.status === 401) {
        sessionStorage.removeItem(PASSWORD_KEY);
        setPassword('');
      }
      setError(err instanceof Error ? err.message : 'Erro ao falar com o assistente.');
    } finally {
      setIsBusy(false);
      setProgress('');
    }
  };

  const resetConversation = () => {
    setMessages([]);
    setError('');
    setInput('');
  };

  const savePassword = (e: React.FormEvent) => {
    e.preventDefault();
    const value = passwordInput.trim();
    if (!value) return;
    sessionStorage.setItem(PASSWORD_KEY, value);
    setPassword(value);
    setPasswordInput('');
    setError('');
  };

  const bubbles = messages
    .map((m, i) => ({ key: i, role: m.role, text: visibleText(m) }))
    .filter(b => b.text);

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="fixed bottom-6 right-6 z-40 flex items-center gap-2 rounded-full bg-brand-primary px-5 py-3 text-sm font-bold text-white shadow-xl ring-2 ring-brand-gold hover:brightness-110 cursor-pointer"
        aria-label="Abrir assistente da loja"
      >
        <Sparkles className="h-4 w-4 text-brand-gold" />
        Assistente
      </button>
    );
  }

  return (
    <div className="fixed bottom-6 right-6 z-40 flex h-[min(600px,calc(100vh-3rem))] w-[min(400px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
      {/* Cabeçalho */}
      <div className="flex items-center justify-between bg-brand-primary px-4 py-3 text-white">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-brand-gold" />
          <div>
            <p className="text-sm font-bold leading-tight">Assistente da Loja</p>
            <p className="text-[11px] text-white/70 leading-tight">Estoque, preços e vendas</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={resetConversation}
            disabled={isBusy || messages.length === 0}
            className="rounded-lg p-1.5 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
            title="Nova conversa"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="rounded-lg p-1.5 hover:bg-white/10 cursor-pointer"
            title="Fechar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!password ? (
        <form onSubmit={savePassword} className="flex flex-1 flex-col justify-center gap-3 p-6">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
            <Lock className="h-5 w-5 text-slate-600" />
          </div>
          <p className="text-center text-sm text-slate-600">Digite a senha do assistente para começar.</p>
          <input
            type="password"
            value={passwordInput}
            onChange={e => setPasswordInput(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-brand-primary focus:outline-none"
            placeholder="Senha do assistente"
            autoFocus
          />
          {error && <p className="text-center text-xs text-rose-600">{error}</p>}
          <button
            type="submit"
            className="rounded-xl bg-brand-primary py-2 text-sm font-bold text-white hover:brightness-110 cursor-pointer"
          >
            Entrar
          </button>
        </form>
      ) : (
        <>
          {/* Mensagens */}
          <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-4">
            {bubbles.length === 0 && (
              <div className="space-y-2">
                <p className="text-sm text-slate-600">
                  Olá! Pergunte sobre estoque, preços, tamanhos ou vendas. Algumas ideias:
                </p>
                {SUGGESTIONS.map(s => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="block w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-xs text-slate-700 hover:border-brand-primary cursor-pointer"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            {bubbles.map(b => (
              <div key={b.key} className={`flex ${b.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${
                    b.role === 'user'
                      ? 'rounded-br-sm bg-brand-primary text-white'
                      : 'rounded-bl-sm border border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  {b.text}
                </div>
              </div>
            ))}

            {progress && (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <div className="h-3 w-3 animate-spin rounded-full border-2 border-brand-primary border-t-transparent" />
                {progress}
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
            )}
          </div>

          {/* Campo de pergunta */}
          <form
            onSubmit={e => {
              e.preventDefault();
              send(input);
            }}
            className="flex items-center gap-2 border-t border-slate-200 p-3"
          >
            <input
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="Pergunte algo sobre a loja..."
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-brand-primary focus:outline-none"
              disabled={isBusy}
            />
            <button
              type="submit"
              disabled={isBusy || !input.trim()}
              className="rounded-xl bg-brand-primary p-2.5 text-white hover:brightness-110 disabled:opacity-40 cursor-pointer"
              aria-label="Enviar"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </>
      )}
    </div>
  );
};
