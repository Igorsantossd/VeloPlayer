import { deleteApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Verifique a configuração do Firebase: cliente offline.');
    }
  }
}

export async function loginAdminAccount(email: string, password: string): Promise<User> {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  return credential.user;
}

export async function resendVerificationMail(user: User): Promise<void> {
  await sendEmailVerification(user);
}

export async function sendAdminPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function createBranchAuthAccount(
  email: string,
  password: string,
): Promise<{ uid: string; email: string }> {
  const cleanEmail = email.trim().toLowerCase();
  const appName = `vp-branch-provision-${Date.now()}`;
  const existing = getApps().find((a) => a.name === appName);
  const secondaryApp = existing ?? initializeApp(firebaseConfig, appName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const credential = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, password);
    const uid = credential.user.uid;
    await signOut(secondaryAuth);
    return { uid, email: cleanEmail };
  } finally {
    await deleteApp(secondaryApp).catch(() => undefined);
  }
}

export const RESELLER_AUTH_DOMAIN = 'revenda.veloplayer.app';

export function normalizeResellerUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 48);
}

export function resolveResellerAuthEmail(usernameOrEmail: string): string {
  const trimmed = usernameOrEmail.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return trimmed;
  const user = normalizeResellerUsername(trimmed);
  return user ? `${user}@${RESELLER_AUTH_DOMAIN}` : '';
}

export async function createResellerAuthAccount(
  usernameOrEmail: string,
  password: string,
): Promise<{ uid: string; email: string; username: string }> {
  const cleanInput = usernameOrEmail.trim().toLowerCase();
  const cleanEmail = resolveResellerAuthEmail(cleanInput);
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Informe um usuário válido (letras, números, ponto ou traço) ou e-mail.');
  }
  const username = cleanInput.includes('@')
    ? normalizeResellerUsername(cleanInput.split('@')[0] || '')
    : normalizeResellerUsername(cleanInput);
  const appName = `vp-reseller-provision-${Date.now()}`;
  const existing = getApps().find((a) => a.name === appName);
  const secondaryApp = existing ?? initializeApp(firebaseConfig, appName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const credential = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, password);
    const uid = credential.user.uid;
    await signOut(secondaryAuth);
    return { uid, email: cleanEmail, username };
  } finally {
    await deleteApp(secondaryApp).catch(() => undefined);
  }
}

export async function logoutAccount(): Promise<void> {
  return signOut(auth);
}

export function formatAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'O login por E-mail/Senha ainda não está ativado no Firebase Console (Authentication → Sign-in method → E-mail/senha).';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Usuário, e-mail ou senha inválidos.';
    case 'auth/email-already-in-use':
      return 'Este usuário ou e-mail já está cadastrado.';
    case 'auth/weak-password':
      return 'A senha deve ter pelo menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'Informe um endereço de e-mail válido.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
    case 'auth/network-request-failed':
      return 'Sem conexão com a internet para autenticar.';
    default:
      return 'Não foi possível concluir a autenticação. Verifique os dados e tente novamente.';
  }
}

testConnection();
