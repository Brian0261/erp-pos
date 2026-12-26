# Primer acceso al VPS-1 de OVHcloud: guía del propietario (PREPROD-GATE-1)

Estado (2026-12-25): **en curso.** Hechos los pasos 1 a 4 y el inventario (7); falta el modo de rescate (5). Son los pasos previos al [Bloque 4](PREPROD_BLOCK4_EXECUTION.md): los hace el propietario, no instalan nada de InkToy y ocupan alrededor de una hora. Los nombres del panel son los de la guía en inglés del proveedor; en español pueden variar.

**Nunca se comparten,** ni por chat ni en capturas: contraseñas, el enlace del correo de entrega, códigos de verificación o de respaldo, claves privadas ni claves de AWS. La IPv4 y la IPv6 no son secretas, pero no se escriben en el repositorio ni en el PR.

## 1 · Proteger la cuenta (10 min)

1. *My account → Security and login → Sign-in and 2FA*: añadir la aplicación de códigos y, cuando lleguen, las llaves de seguridad.
2. Generar los 10 códigos de respaldo e imprimirlos. Dos copias, en dos lugares.
3. Comprobar que el correo de contacto técnico es tuyo y tiene su propia verificación en dos pasos: ahí llega la credencial del modo de rescate.

Esta cuenta es la entrada de emergencia al servidor: quien la controle puede reinstalarlo.

## 2 · Leer el panel (10 min)

*Bare Metal Cloud → VPS → tu VPS → pestaña Overview*. No pulsar *Reinstall* ni *Upgrade*.

| Dato que hace falta | Dónde está | Para qué |
| --- | --- | --- |
| Sistema y versión | *Distribution* | Se espera Ubuntu 24.04 |
| Región, con el texto exacto | *Region* | Elegir la región de AWS. En una *Local Zone* no hay instantáneas |
| Modelo, procesador, memoria y disco | *Your configuration* | Confirmar 2 vCores, 4 GB y 40 GB |
| Modo de arranque | *Boot* | Debe ser normal (LOCAL) |
| IPv4, IPv6 y puerta de enlace IPv6 | *Connection details* | Acceso y permisos de AWS |
| Instantánea: *Enabled* o *Disabled* | *Backup → Snapshot* | Fase 7 |
| Copia automática: tipo, día y hora | *Backup → Automated backup* | Que no coincida con las copias de InkToy (02:30 a 04:00, hora del servidor) |
| Fecha de renovación y si es automática | *Subscription* | Evitar un corte por vencimiento |
| **Nombre** del usuario inicial, sin la contraseña | Correo de entrega | Primer acceso; suele ser `ubuntu` |

Si el sistema no es Ubuntu 24.04, **no lo reinstales todavía**: avisa. El servidor está vacío y se decide en un minuto.

## 3 · Consola KVM: teclado y huella (10 min)

Va **antes** que SSH: la contraseña no se escribe en un servidor cuya huella no se ha comprobado.

1. En la página del VPS, pestaña *KVM Console*. El teclado puede ser distinto: en `login:`, que se ve, escribir caracteres de prueba que **no** sean la contraseña (por ejemplo `zy-_/:;@#1`), comprobar que salen iguales y borrarlos.
2. Entrar con el usuario inicial y la contraseña temporal del correo. Al escribirla no se ve nada: es normal. Si obliga a cambiarla, la nueva se guarda en el gestor de contraseñas.
3. Mostrar la huella real del servidor, anotarla y salir con `exit`:

   ```bash
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
   ```

## 4 · Primer acceso por SSH (10 min)

Desde PowerShell o desde Ubuntu en WSL; cada uno guarda sus propias huellas.

```powershell
ssh ubuntu@<IPV4>
```

1. La primera vez muestra `ED25519 key fingerprint is SHA256:…` y pregunta si se continúa. Comparar **todos** los caracteres con la huella anotada. Solo si son iguales, `yes`.
2. **Si no coincide,** responder `no`, no escribir la contraseña y avisar.
3. Después pide la contraseña. Al terminar, `exit`.

Si `ssh` no existe en Windows: *Configuración → Sistema → Características opcionales → Cliente OpenSSH*. Si da *Connection timed out*, comprobar la IPv4 y probar desde otra red; no cambiar nada en el servidor.

## 5 · Modo de rescate (20 min)

Se prueba ahora, con el servidor vacío. Reinicia el VPS en un sistema auxiliar y no cambia el disco.

1. *Overview → General information → ⋮ → Reboot in rescue mode → Confirm*. Tarda varios minutos.
2. Esperar el correo con la credencial temporal; también está en *My messages*.
3. Entrar con un registro de huellas aparte. En rescate la huella es otra y no se puede comprobar antes: su credencial es temporal y no se usa en ningún otro sitio. **No borrar la huella anotada:** es la que protege la vuelta.

   ```powershell
   ssh -o UserKnownHostsFile=~/.ssh/known_hosts_rescate root@<IPV4>
   ```

4. Comprobar que el disco se lee, sin escribir en él. `lsblk` muestra el disco del VPS, de 40 GB, normalmente como `sdb1`:

   ```bash
   lsblk
   mount -o ro,noload /dev/sdb1 /mnt && ls /mnt && umount /mnt
   exit
   ```

5. Volver al arranque normal: *⋮ → Reboot my VPS*, con la casilla *Reboot in rescue mode* **sin marcar**.
6. Entrar con el usuario normal, sin tocar el registro de huellas. Si `ssh` avisa de que la huella ha cambiado, **no seguir**: el servidor que responde no es el mismo.

## 6 · Qué enviar

```text
Sistema:                 Región:                  Modo de arranque:
vCores / memoria / disco:
IPv4:                    IPv6:                    Puerta IPv6:
Usuario inicial (solo el nombre):
Instantánea (Enabled/Disabled):
Copia automática (tipo, día, hora):
Renovación (fecha, automática sí/no):
Verificación en dos pasos y códigos en papel (sí/no):
Consola KVM entra (sí/no):       Huella coincide (sí/no):
Rescate probado y disco leído (sí/no):
```

Con esto, y sin entrar en el servidor, se propone la región de AWS, se rellenan las plantillas y se prepara el grupo A.

## 7 · Grupo A: el inventario

Es de solo lectura y lo puede lanzar el propietario: entrar por SSH, pegar el bloque de la [fase 1](PREPROD_BLOCK4_EXECUTION.md#fase-1--inventario-solo-lectura-o) y enviar la salida. No contiene secretos.

## Qué no hacer todavía

No instalar paneles, Docker ni programas. No abrir puertos ni crear más usuarios. No activar el firewall de red del proveedor, salvo la [protección temporal de SSH](PREPROD_BLOCK4_EXECUTION.md#fase-5--firewall-ipv4-e-ipv6-antes-de-instalar-docker-o) y con autorización. No apuntar ningún dominio al servidor. No crear la instantánea: solo cabe una y va en la fase 7.

## Fuentes

OVHcloud, consultadas el 2026-12-25: [primeros pasos](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/starting-with-a-vps), [panel del VPS](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/understand-vps-control-panel), [consola KVM](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/using-kvm-for-vps), [modo de rescate](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/rescue), [instantáneas](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/using-snapshots-on-a-vps) y [verificación en dos pasos](https://docs.ovhcloud.com/en/guides/account-and-service-management/account-information/secure-ovhcloud-account-with-2fa).
