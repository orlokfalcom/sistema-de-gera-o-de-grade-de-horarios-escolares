# Senhas Iniciais — H.E.I (Horário Escolar Inteligente)

> **Atenção:** Altere as senhas iniciais após o primeiro acesso usando o botão **🔑 Senha** na barra superior.

## Credenciais iniciais de acesso

| Usuário | Nome / Perfil | Senha Inicial |
| :--- | :--- | :--- |
| `admin` | Administrador | `Admin@2026` |
| `direcao` | Direção Escolar | `Direcao@2026` |
| `coordenacao` | Coordenação Pedagógica | `Coord@2026` |
| `secretaria` | Secretaria Escolar | `Secretaria@2026` |

## Perfis de acesso (RBAC) e governança

| Perfil | Permissões principais |
| :--- | :--- |
| `Administrador` | Acesso total, **Gestão de Usuários** (criar, redefinir senhas e remover contas), **Trilha de Auditoria** e limpeza de dados |
| `Direção` | Gestão escolar completa, **Trilha de Auditoria**, exportação de relatórios executivos e limpeza de dados |
| `Coordenação` | Planejamento pedagógico, ementas, turmas, docentes, cargas, geração/edição de grades e configurações |
| `Secretaria` | Cadastros operacionais, consulta/impressão de grades, Substituto Rápido, WhatsApp e calendário `.ics` |

## Comportamento de sessão

- **Sempre deslogado ao carregar o site:** a sessão autenticada existe apenas em memória (não utiliza cookies persistentes, `sessionStorage` nem grava estado logado em `localStorage`). Ao recarregar a página, abrir em nova aba ou retornar pelo histórico do navegador, o sistema sempre solicita login novamente.
- **Alteração de senha:** após autenticar, clique em **🔑 Senha** na barra superior para trocar a senha do usuário conectado (mínimo de 6 caracteres).
  - No **Modo Navegador (GitHub Pages)**, o novo hash com salt é salvo localmente no navegador (`hie_auth_users_v1`).
  - No **Modo Servidor (Flask + SQLite)**, o novo hash PBKDF2-SHA256 é gravado na tabela `users` em `hie.db`.
- **Encerramento manual:** clique em **Sair** na barra superior para encerrar a sessão imediatamente e voltar à tela de login.
