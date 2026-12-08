'use client';

/**
 * Login do painel administrativo com Firebase Authentication.
 *
 * As senhas NÃO ficam no código: cada papel (dono e funcionário) é uma conta de
 * e-mail/senha criada no console do Firebase. A tela de login continua pedindo
 * só o papel e a senha; o e-mail da conta vem daqui.
 *
 * Se mudar estes e-mails, mude também a lista em firestore.rules.
 */
import { useEffect, useState } from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  User,
} from 'firebase/auth';
import { auth } from './firebase';

export type AuthRole = 'owner' | 'staff' | null;

export const ADMIN_ACCOUNTS: Record<'owner' | 'staff', string> = {
  owner: process.env.NEXT_PUBLIC_ADMIN_OWNER_EMAIL || 'planetacal4b@gmail.com',
  staff: process.env.NEXT_PUBLIC_ADMIN_STAFF_EMAIL || 'caixa@planetacalcados4b.com.br',
};

export const ROLE_LABELS: Record<'owner' | 'staff', string> = {
  owner: 'Proprietário / Gerente',
  staff: 'Operador / Vendedor',
};

/** Papel da conta logada, ou null se não for uma das contas do painel. */
export function roleFromUser(user: User | null): AuthRole {
  const email = user?.email?.toLowerCase();
  if (!email) return null;
  if (email === ADMIN_ACCOUNTS.owner.toLowerCase()) return 'owner';
  if (email === ADMIN_ACCOUNTS.staff.toLowerCase()) return 'staff';
  return null;
}

export interface AdminAuthState {
  isChecking: boolean;
  user: User | null;
  role: AuthRole;
}

/** Acompanha o login do Firebase. Só considera logado quem for dono ou funcionário. */
export function useAdminAuth(): AdminAuthState {
  const [state, setState] = useState<AdminAuthState>({ isChecking: true, user: null, role: null });

  useEffect(() => {
    if (!auth) {
      setState({ isChecking: false, user: null, role: null });
      return;
    }
    return onAuthStateChanged(auth, user => {
      const role = roleFromUser(user);
      setState({ isChecking: false, user: role ? user : null, role });
    });
  }, []);

  return state;
}

/** Faz login com a senha do papel escolhido. Lança erro com mensagem em português. */
export async function loginAdmin(role: 'owner' | 'staff', password: string, remember: boolean): Promise<void> {
  if (!auth) throw new Error('Login indisponível: Firebase não está configurado.');
  await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
  try {
    await signInWithEmailAndPassword(auth, ADMIN_ACCOUNTS[role], password);
  } catch (err: any) {
    const code: string = err?.code || '';
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found' ||
      code === 'auth/invalid-email'
    ) {
      throw new Error('Senha incorreta. Verifique suas credenciais de acesso.');
    }
    if (code === 'auth/too-many-requests') {
      throw new Error('Muitas tentativas erradas. Aguarde alguns minutos e tente novamente.');
    }
    if (code === 'auth/network-request-failed') {
      throw new Error('Sem conexão com a internet. Verifique a rede e tente novamente.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error('Login por e-mail e senha não está ativado no Firebase.');
    }
    console.error('Erro no login do painel:', err);
    throw new Error(`Erro ao autenticar (${code || 'desconhecido'}). Tente novamente.`);
  }
}

export async function logoutAdmin(): Promise<void> {
  if (auth) await signOut(auth);
  if (typeof window !== 'undefined') window.location.reload();
}
