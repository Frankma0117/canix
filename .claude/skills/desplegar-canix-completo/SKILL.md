---
name: desplegar-canix-completo
description: Despliegue completo de Canix - pruebas, revisión, commit en español, push, deploy, verificación en producción y rollback si falla. Úsala cuando pidan "desplegar todo", "subir a producción" o un release completo.
---

Responder en español, breve. Hacer commit y push solo porque el usuario invocó esta skill; nunca tocar n8n, maniksero, cania-web, panel, aula-interactiva ni brindix.

1. **Pruebas:** ejecutar la skill `probar-canix` hasta pasos 1-4. Si algo falla, parar.
2. **Revisión:** `/code-review low` sobre el diff si hay cambios de lógica; arreglar lo importante.
3. **Secretos:** `git status` y `git diff --stat`; no incluir `.env`, `data/`, `auth_info/`, `.vscode/` ni scripts temporales. Comprobar que no haya claves en el diff (`git diff | grep -iE "api[_-]?key|secret|token"` solo para ver coincidencias, sin imprimir valores).
4. **Commit** en español con la skill `commit` (agrupa por tema; atribución según el sistema). Anotar el hash previo en producción: `ssh manuel@169.58.79.154 "cd /opt/canix && git rev-parse --short HEAD"`.
5. **Push** `git push origin main` y deploy: `ssh manuel@169.58.79.154 "sudo /opt/canix/deploy.sh" 2>&1 | tail -40`. Si falla la primera vez en better-sqlite3, reejecutar una vez.
6. **Verificar:** `systemctl is-active canix`, `journalctl -u canix -n 40 --no-pager` (sin errores de migración), `curl` a `https://canix.cania.app`, `/llms.txt`, `/sitemap.xml` y las páginas nuevas de la landing (200).
7. **Rollback** si la app no queda activa o la migración falla: informar al usuario con el hash previo y proponer `git revert` + deploy; no forzar `reset --hard` ni push forzado sin permiso.
8. **Cierre:** avisar de lo que quedó sin probar en real y, si cambió la landing, que IndexNow se notifica en producción.
