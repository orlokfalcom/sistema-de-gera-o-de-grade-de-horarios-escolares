/**
 * H.E.I — Módulo de Autenticação (Sessão exclusivamente em memória)
 *
 * Política de segurança:
 * - A sessão ativa (usuário autenticado e token) NUNCA é gravada em localStorage,
 *   sessionStorage ou cookies.
 * - Sempre que a página for carregada ou recarregada (inclusive via cache voltar/avançar),
 *   o sistema inicia deslogado na tela de autenticação.
 */
(function (global) {
  'use strict';

  const USERS_STORAGE_KEY = 'hie_auth_users_v1';

  // Contas iniciais com hash SHA-256 + salt (senhas iniciais documentadas em senha.md)
  const INITIAL_USERS = [
    {
      username: 'admin',
      name: 'Administrador',
      role: 'Administrador',
      salt: 'hie_s_adm_26',
      hash: 'e5e22c5600dec363ca181bec4c50540413cb8ad78fae93ab346bc04cde18df36'
    },
    {
      username: 'direcao',
      name: 'Direção Escolar',
      role: 'Direção',
      salt: 'hie_s_dir_26',
      hash: '230779751a8b70713a722fb21041d1ee97e03ee5148d8f97552b769dd045151e'
    },
    {
      username: 'coordenacao',
      name: 'Coordenação Pedagógica',
      role: 'Coordenação',
      salt: 'hie_s_coo_26',
      hash: 'dce8ec62c4ede67c268b4c1a2fd649b6f15cea57f1c178d3982020e505a09abd'
    },
    {
      username: 'secretaria',
      name: 'Secretaria Escolar',
      role: 'Secretaria',
      salt: 'hie_s_sec_26',
      hash: '79c3b7745778242cfe7a54b5770d2b52a446716338ef3b8a2185af1c48e0f6b1'
    }
  ];

  // Estado da sessão APENAS em memória (zerado em todo carregamento da página)
  let currentUser = null;
  let authToken = null;
  const listeners = new Set();

  function isServerMode() {
    const meta = document.querySelector('meta[name="hie-mode"]');
    return Boolean(meta && meta.content === 'server');
  }

  // SHA-256 em JS puro (funciona em HTTPS, localhost e file:// sem dependências)
  function sha256(message) {
    let bytes;
    if (typeof TextEncoder !== 'undefined') {
      bytes = new TextEncoder().encode(String(message));
    } else {
      const utf8 = unescape(encodeURIComponent(String(message)));
      bytes = new Uint8Array(utf8.length);
      for (let i = 0; i < utf8.length; i++) bytes[i] = utf8.charCodeAt(i);
    }

    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];

    const H = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];

    const bitLen = bytes.length * 8;
    const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(bytes);
    padded[bytes.length] = 0x80;

    const dv = new DataView(padded.buffer);
    dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    dv.setUint32(paddedLen - 4, bitLen >>> 0, false);

    const W = new Uint32Array(64);
    for (let offset = 0; offset < paddedLen; offset += 64) {
      for (let i = 0; i < 16; i++) {
        W[i] = dv.getUint32(offset + i * 4, false);
      }
      for (let i = 16; i < 64; i++) {
        const s0 = ((W[i - 15] >>> 7) | (W[i - 15] << 25)) ^ ((W[i - 15] >>> 18) | (W[i - 15] << 14)) ^ (W[i - 15] >>> 3);
        const s1 = ((W[i - 2] >>> 17) | (W[i - 2] << 15)) ^ ((W[i - 2] >>> 19) | (W[i - 2] << 13)) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }

      let a = H[0], b = H[1], c = H[2], d = H[3];
      let e = H[4], f = H[5], g = H[6], h = H[7];

      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;

        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }

      H[0] = (H[0] + a) >>> 0;
      H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0;
      H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0;
      H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0;
      H[7] = (H[7] + h) >>> 0;
    }

    return H.map((x) => x.toString(16).padStart(8, '0')).join('');
  }

  function hashPassword(salt, password) {
    return sha256(`${salt}:${password}`);
  }

  function generateSalt() {
    const arr = new Uint8Array(8);
    if (global.crypto && global.crypto.getRandomValues) {
      global.crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    return 'hie_' + Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function loadLocalUsers() {
    try {
      const raw = localStorage.getItem(USERS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // fallback para contas iniciais
    }
    const seeded = INITIAL_USERS.map((u) => ({ ...u }));
    try {
      localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(seeded));
    } catch {
      // ignora erro de quota
    }
    return seeded;
  }

  function saveLocalUsers(users) {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users));
  }

  function notify() {
    const userCopy = currentUser ? { ...currentUser } : null;
    for (const cb of listeners) {
      try {
        cb(userCopy);
      } catch {
        // ignora erro em ouvinte
      }
    }
  }

  function clearMemorySession() {
    currentUser = null;
    authToken = null;
  }

  const Auth = {
    isAuthenticated() {
      return Boolean(currentUser);
    },

    getUser() {
      return currentUser ? { ...currentUser } : null;
    },

    getAuthHeaders() {
      return authToken ? { 'X-Auth-Token': authToken } : {};
    },

    onChange(cb) {
      if (typeof cb === 'function') listeners.add(cb);
      return () => listeners.delete(cb);
    },

    async login(username, password) {
      const cleanUser = String(username || '').trim().toLowerCase();
      const rawPass = String(password || '');
      if (!cleanUser || !rawPass) {
        throw new Error('Informe usuário e senha.');
      }

      if (isServerMode()) {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: cleanUser, password: rawPass })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Usuário ou senha inválidos.');
        }
        authToken = data.token || null;
        currentUser = data.user || { username: cleanUser, name: cleanUser, role: 'Usuário' };
        notify();
        return { ...currentUser };
      }

      const users = loadLocalUsers();
      const found = users.find((u) => String(u.username || '').toLowerCase() === cleanUser);
      if (!found || hashPassword(found.salt, rawPass) !== found.hash) {
        throw new Error('Usuário ou senha inválidos.');
      }

      currentUser = {
        username: found.username,
        name: found.name,
        role: found.role
      };
      authToken = null;
      notify();
      return { ...currentUser };
    },

    async logout({ silent = false } = {}) {
      const tokenToRevoke = authToken;
      clearMemorySession();

      if (isServerMode() && tokenToRevoke) {
        fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'X-Auth-Token': tokenToRevoke }
        }).catch(() => {});
      }

      if (!silent) {
        notify();
      }
    },

    async changePassword(currentPassword, newPassword) {
      if (!currentUser) {
        throw new Error('Faça login para alterar a senha.');
      }
      const cur = String(currentPassword || '');
      const next = String(newPassword || '');
      if (next.length < 6) {
        throw new Error('A nova senha deve ter pelo menos 6 caracteres.');
      }

      if (isServerMode()) {
        const res = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...this.getAuthHeaders()
          },
          body: JSON.stringify({ current_password: cur, new_password: next })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Não foi possível alterar a senha.');
        }
        return { ok: true, message: data.message || 'Senha alterada com sucesso.' };
      }

      const users = loadLocalUsers();
      const idx = users.findIndex(
        (u) => String(u.username || '').toLowerCase() === currentUser.username.toLowerCase()
      );
      if (idx === -1) {
        throw new Error('Usuário não encontrado.');
      }
      if (hashPassword(users[idx].salt, cur) !== users[idx].hash) {
        throw new Error('Senha atual incorreta.');
      }
      const newSalt = generateSalt();
      users[idx] = {
        ...users[idx],
        salt: newSalt,
        hash: hashPassword(newSalt, next)
      };
      saveLocalUsers(users);
      return { ok: true, message: 'Senha alterada com sucesso.' };
    },

    handleUnauthorized() {
      if (currentUser || authToken) {
        clearMemorySession();
        notify();
      }
    }
  };

  // Garante estado sempre deslogado ao restaurar página pelo cache do navegador (bfcache)
  global.addEventListener('pageshow', (event) => {
    if (event.persisted || currentUser || authToken) {
      Auth.logout({ silent: false });
    }
  });

  // Limpa sessão em memória ao sair/recarregar a página
  global.addEventListener('pagehide', () => {
    const tokenToRevoke = authToken;
    clearMemorySession();
    if (isServerMode() && tokenToRevoke && navigator.sendBeacon) {
      try {
        const blob = new Blob([JSON.stringify({ token: tokenToRevoke })], { type: 'application/json' });
        navigator.sendBeacon('/api/auth/logout', blob);
      } catch {
        // ignora erro no unload
      }
    }
  });

  // Garante inicialização deslogada (remove qualquer resquício indevido em sessionStorage)
  clearMemorySession();

  global.HIEAuth = Auth;
})(window);
