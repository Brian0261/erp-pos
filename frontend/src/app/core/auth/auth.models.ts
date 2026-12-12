export interface LoginRequest {
  usernameOrEmail: string;
  password: string;
}

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  roles: string[];
}

/**
 * Estado verificado de la sesion (login 200 y bootstrap). No hay token de acceso: la credencial es una cookie HttpOnly.
 * `bindingId` es publico; `csrfToken` es derivado, vive solo en memoria de la pestana y nunca se persiste.
 */
export interface SessionState {
  bindingId: string;
  expiresAt: string;
  csrfToken: string;
  user: UserProfile;
}

export type LoginResponse = SessionState;
