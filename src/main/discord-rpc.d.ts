/** Minimal typings for the `discord-rpc` IPC client (the package ships none). */
declare module 'discord-rpc' {
  import { EventEmitter } from 'node:events';

  export interface RPCActivity {
    details?: string;
    state?: string;
    startTimestamp?: number;
    endTimestamp?: number;
    largeImageKey?: string;
    largeImageText?: string;
    smallImageKey?: string;
    smallImageText?: string;
    buttons?: Array<{ label: string; url: string }>;
    party?: { id: string; size: [number, number] };
    secrets?: { join?: string; match?: string; spectate?: string };
    instance?: boolean;
  }

  export interface RPCUser {
    id: string;
    username?: string;
    avatar?: string | null;
  }

  export interface RPCClientEvents {
    ready: [];
    connected: [];
    disconnected: [];
    error: [Error];
    GAME_JOIN: [{ secret?: string }];
    ACTIVITY_JOIN: [{ secret?: string }];
    ACTIVITY_JOIN_REQUEST: [{ user?: RPCUser }];
  }

  export class Client extends EventEmitter {
    user: RPCUser | null;
    application: { id?: string; name?: string } | null;
    accessToken: string | undefined;
    constructor(options: { transport: 'ipc' });
    connect(clientId: string): Promise<this>;
    login(options: {
      clientId: string;
      scopes?: string[];
      accessToken?: string;
      clientSecret?: string;
      rpcToken?: boolean;
      redirectUri?: string;
    }): Promise<this>;
    authenticate(accessToken: string): Promise<this>;
    request<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
    subscribe(
      event: string,
      args?: Record<string, unknown>
    ): Promise<{ unsubscribe: () => Promise<unknown> }>;
    sendJoinInvite(user: string): Promise<unknown>;
    sendJoinRequest(user: string): Promise<unknown>;
    closeJoinRequest(user: string): Promise<unknown>;
    setActivity(args: RPCActivity): Promise<unknown>;
    clearActivity(): Promise<unknown>;
    destroy(): Promise<void>;
    on<E extends keyof RPCClientEvents>(
      event: E,
      listener: (...args: RPCClientEvents[E]) => void
    ): this;
    once<E extends keyof RPCClientEvents>(
      event: E,
      listener: (...args: RPCClientEvents[E]) => void
    ): this;
  }

  const RPC: {
    Client: typeof Client;
    register(clientId: string): void;
  };
  export default RPC;
}
