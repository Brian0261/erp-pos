# AWS como complemento: procedimiento exacto (PREPROD-GATE-1)

Estado (2026-12-25): **preparado; nada creado.** No autoriza a crear recursos ni a activar nada de pago. El porqué está en el [runbook §5.1 y §6](PREPROD_VPS_RUNBOOK.md#51-amazon-s3-como-destino-de-pgbackrest-sin-crear); el momento de cada paso, en el [Bloque 4](PREPROD_BLOCK4_EXECUTION.md) (fases 0, 10 y 12).

**P** propietario · **O** operador. Las órdenes de AWS se escriben en CloudShell, con el usuario administrador y MFA. Las plantillas, el comprobador de permisos y la restauración se probaron en local con servicios falsos; **nada se ha probado contra AWS**.

| Límite del diseño | Valor |
| --- | --- |
| Métricas y alarmas | 10 y 10, las del nivel gratuito permanente |
| Registros enviados a AWS | Ninguno |
| Servicios | S3, IAM, CloudWatch (métricas y alarmas), SNS, Budgets. Sin KMS, sin agente, sin métricas de solicitudes de S3, sin otros |

| Pieza | ¿Hace falta para el piloto? | Desde cuándo |
| --- | --- | --- |
| Raíz protegida, administrador con MFA y presupuesto con avisos (§1 y §2) | **Sí** | Antes de crear nada |
| Bucket privado con versionado, e identidades `backup` y `recovery` (§4 y §6) | **Sí**: sin ellos no hay recuperación fuera del servidor | Fase 10 |
| Retención de 28 días (§5) | **Sí**: sin ella, quien controle el VPS puede inutilizar las copias (H-18) | Antes de la primera copia |
| Frase de cifrado y credencial `recovery` custodiadas fuera del VPS y probadas | **Sí** | Fase 9; se prueba en R8 y R9 |
| CloudWatch, SNS e identidad `monitor` | **Sí**: es el único aviso que llega con el servidor caído (B-14) | Fase 12, antes de medir |
| Registro propio de CloudTrail en S3 | Se puede aplazar: el historial de eventos de 90 días viene activado y no cuesta | Tras el piloto |
| Registros de la aplicación en CloudWatch Logs (A-11) | Decisión del propietario antes de abrir a clientes; no bloquea los ensayos | Antes del piloto |
| Segundo proveedor para la copia lógica | Hoy forma parte de B-04. Propuesta: aplazarlo mientras la retención esté activa; lo decide el propietario | Decisión antes del piloto |
| Modo *compliance*, KMS, Route 53, otras regiones y cualquier servicio de cómputo | No | — |

## 1 · Cuenta y MFA (P)

1. Alta en **plan de pago**: el gratuito se cierra a los 6 meses o al agotar los créditos, y con él las copias.
2. Raíz: dos llaves FIDO2, sin claves de acceso, sin uso diario.
3. Un usuario administrador nominal, solo de consola, con MFA y sin claves de acceso.

**Comprobar** en CloudShell: `aws iam get-account-summary --query 'SummaryMap.[AccountMFAEnabled,AccountAccessKeysPresent]' --output text` devuelve `1 0`.

## 2 · Presupuesto con avisos, antes que cualquier recurso (P)

```bash
A=$(aws sts get-caller-identity --query Account --output text); read -rp 'Correo para los avisos: ' M
N="[$(for x in 'ACTUAL 50' 'ACTUAL 80' 'ACTUAL 100' 'FORECASTED 100'; do set -- $x; printf '%s{"Notification":{"NotificationType":"%s","ComparisonOperator":"GREATER_THAN","Threshold":%s,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"%s"}]}' "$c" $1 $2 "$M"; c=,; done)]"
aws budgets create-budget --account-id $A --budget '{"BudgetName":"inktoy-mensual","BudgetLimit":{"Amount":"5","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST"}' --notifications-with-subscribers "$N"
```

Un presupuesto sin acciones no cuesta. **Avisa con horas de retraso y no detiene el gasto.**

## 3 · Región, cuando se conozca la ubicación del VPS (P)

La más cercana que **no** comparta zona metropolitana ni proveedor de red local con el VPS. No se elige antes de la fase 1.

| VPS en | Región propuesta | Se evita |
| --- | --- | --- |
| Canadá o Estados Unidos | `us-east-2` (Ohio) | `ca-central-1` si está en Quebec, `us-east-1` si está en Virginia, `us-west-2` si está en Oregón |
| Europa | `eu-west-1` (Irlanda) | La de la misma ciudad: Fráncfort, Londres o París |
| Otra | Decidir con la latencia medida desde el VPS | La de la misma ciudad |

Desde el VPS: `for i in 1 2 3; do curl -so /dev/null -w '%{time_connect} s\n' https://s3.<REGION>.amazonaws.com; done`. Con un segmento de WAL por minuto basta con menos de 0,2 s. Las tarifas de la estimación (§9) son de `us-east-2`: con otra región se recalculan.

## 4 · Bucket privado (P)

`render.sh` (fase 10) rellena las plantillas fuera de AWS. Se suben a CloudShell los JSON de su salida.

```bash
B=<BUCKET>; R=<REGION>        # nombre sin puntos; con R=us-east-1 se omite --create-bucket-configuration
aws s3api create-bucket --bucket $B --region $R --create-bucket-configuration LocationConstraint=$R --object-lock-enabled-for-bucket
aws s3api put-public-access-block --bucket $B --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-policy --bucket $B --policy file://bucket-policy.json
aws s3api put-bucket-lifecycle-configuration --bucket $B --lifecycle-configuration file://bucket-lifecycle.json
aws s3api get-bucket-versioning --bucket $B; aws s3api get-bucket-encryption --bucket $B; aws s3api get-public-access-block --bucket $B; aws s3api get-bucket-ownership-controls --bucket $B
```

**Puerta:** `Enabled`, `AES256`, los cuatro bloqueos en `true` y `BucketOwnerEnforced`. La opción `--object-lock-enabled-for-bucket` activa el versionado y **permite** la retención, pero todavía no retiene nada: hasta el §5 todo se puede borrar.

## 5 · Retención de 28 días: **propuesta, pendiente de autorización expresa**

Modo *governance*. Desde que se aplica, cada objeto nuevo queda protegido 28 días: el bucket no se puede vaciar antes y ese volumen se paga. Solo la cuenta administradora, con un permiso especial, puede retirarla. *Compliance* no la retira nadie: no se usa en los ensayos.

```bash
aws s3api put-object-lock-configuration --bucket $B --object-lock-configuration file://bucket-object-lock.json
aws s3api get-object-lock-configuration --bucket $B
```

Se aplica **antes** de la primera copia: no protege los objetos anteriores. Sin esta autorización se pueden hacer las fases 10 y 11, pero no se acredita la protección contra borrado (B-06, H-18).

## 6 · Tres identidades independientes (P)

```bash
for u in backup recovery monitor; do aws iam create-user --user-name inktoy-preprod-$u; aws iam put-user-policy --user-name inktoy-preprod-$u --policy-name inktoy --policy-document file://iam-$u-policy.json; done
```

| Identidad | Puede | Su clave vive | Desde |
| --- | --- | --- | --- |
| `backup` | Listar, leer, escribir y marcar como borrado en su prefijo | VPS, `pgbackrest-secrets.conf` | Solo la IPv4 del VPS |
| `recovery` | Leer todo, también versiones anteriores | **Fuera del VPS**, con el propietario | Cualquiera: se usa cuando el VPS ya no existe |
| `monitor` | Publicar métricas en su espacio | VPS, `cloudwatch-credentials` | Solo la IPv4 del VPS |

Las claves se crean en la consola, una a una, y se escriben directamente en su sitio. **Si cambia la IPv4 del VPS** (R9, migración) hay que volver a ejecutar `render.sh` y `put-user-policy` para `backup` y `monitor`: hasta entonces ninguna copia sale del servidor nuevo.

## 7 · Pruebas negativas

**Con solicitudes reales** (O). Un rechazo solo cuenta si AWS responde `403 AccessDenied`: una clave errónea o un corte de red no prueban nada y dan fallo. No imprime la credencial ni la pone en la línea de órdenes.

```bash
C="--region <REGION> --bucket <BUCKET> --environment preprod"
sudo /opt/inktoy/aws/verify-permissions.sh --identity backup  --credentials-file /srv/inktoy/secrets/pgbackrest-secrets.conf $C       # en el VPS
sudo /opt/inktoy/aws/verify-permissions.sh --identity monitor --credentials-file /etc/inktoy/cloudwatch-credentials $C               # en el VPS
bash deploy/production/aws/verify-permissions.sh --identity recovery --credentials-file <ARCHIVO_PRIVADO> $C                          # fuera, tras stanza-create
```

**Puerta:** `PERMISSIONS_OK` en las tres. `backup` deja un objeto de 6 bytes en `permisos/`, retenido como los demás.

**Con el simulador de IAM** (P), para no sacar la clave del VPS ni intentar cambiar la configuración:

```bash
IP=<IPV4_DEL_VPS>; ctx() { echo "ContextKeyName=aws:SourceIp,ContextKeyType=ip,ContextKeyValues=$1"; }
sim() { aws iam simulate-principal-policy --policy-source-arn arn:aws:iam::$A:user/inktoy-preprod-$1 --context-entries "$(ctx $2)" --resource-arns arn:aws:s3:::$B arn:aws:s3:::$B/inktoy/preprod/x \
  --query 'EvaluationResults[?EvalDecision==`allowed`].[EvalActionName,EvalResourceName]' --output text --action-names "${@:3}"; }
for u in backup recovery monitor; do sim $u $IP s3:DeleteObjectVersion s3:BypassGovernanceRetention s3:PutObjectRetention s3:PutBucketObjectLockConfiguration s3:PutBucketVersioning s3:PutBucketPolicy s3:PutLifecycleConfiguration s3:DeleteBucket iam:CreateAccessKey; done
sim backup 203.0.113.9 s3:ListBucket s3:GetObject s3:PutObject s3:DeleteObject      # otra dirección
sim backup $IP s3:GetObject s3:PutObject                                            # control: aquí sí deben salir las dos
```

**Puerta:** nada en las dos primeras; las dos acciones en el control. El simulador lee la política, no la aplica: complementa a las solicitudes reales, no las sustituye.

## 8 · Restaurar fuera del VPS con la identidad de recuperación (O)

Sirve para R8 y para las tres medidas de RPO **sin contratar otro servidor**: basta un equipo con Docker, la imagen PostgreSQL del release y una carpeta privada `$F` con `pgbackrest.conf`, `postgresql.conf`, `pg_hba.conf`, `pg_ident.conf` (salida de `provision-config.sh`) y `secrets.conf`, este con la clave de `recovery` y la frase de cifrado, propiedad de `999:999` y modo `0600`.

```bash
IMG=<ID_DE_LA_IMAGEN>; V=r8; docker volume create $V; docker run --rm --user root -v $V:/d --entrypoint install $IMG -d -o 999 -g 999 -m 700 /d/pgdata
M="-v $V:/var/lib/postgresql/data -v $F/pgbackrest.conf:/etc/pgbackrest/pgbackrest.conf:ro -v $F/secrets.conf:/etc/pgbackrest/conf.d/secrets.conf:ro"
docker run --rm $M --entrypoint pgbackrest $IMG --stanza=inktoy --archive-mode=off restore
docker run -d --name $V $M -v $F/postgresql.conf:/etc/postgresql/postgresql.conf:ro -v $F/pg_hba.conf:/etc/postgresql/pg_hba.conf:ro -v $F/pg_ident.conf:/etc/postgresql/pg_ident.conf:ro --entrypoint postgres $IMG \
  -D /var/lib/postgresql/data/pgdata -c config_file=/etc/postgresql/postgresql.conf -c hba_file=/etc/postgresql/pg_hba.conf -c ident_file=/etc/postgresql/pg_ident.conf -c ssl=off -c listen_addresses= -c max_connections=100
docker exec $V psql -h /run/postgresql -U inktoy_bootstrap -d rpo -Atc 'select pg_is_in_recovery(), max(at) from marca'      # f y la última marca
```

`--archive-mode=off` y una identidad que no puede escribir impiden que la copia restaurada ensucie el repositorio. No publica ningún puerto. Al terminar: `docker rm -f $V && docker volume rm $V`, y borrar `$F`.

## 9 · Avisos y costo

**Avisos:** fase 12 del Bloque 4. Primero el camino, `aws sns publish --topic-arn $T --subject InkToy --message prueba`, y después cada alarma provocada, con la demora anotada por destinatario.

| Concepto | Estimación mensual (`us-east-2`, dic. 2026) |
| --- | --- |
| Escrituras: un segmento y su comprobación por minuto, más las copias | 0,5 a 1,5 USD |
| Listados y lecturas del monitor, cada minuto | 0,3 a 1 USD |
| Almacenamiento: unas 3 completas y el WAL de 28 a 58 días, comprimidos | menos de 0,5 USD |
| CloudWatch, SNS e IAM | 0 dentro del nivel gratuito |
| **Total** | **1 a 3 USD** |

**Medición** a los 2 y a los 7 días, sin activar nada: *Billing → Cost Explorer* (consola; su API sí se cobra) por servicio y tipo de uso, y las métricas diarias gratuitas `BucketSizeBytes` y `NumberOfObjects`. Costo diario × 30 frente a la tabla. Si supera 5 USD: parar y revisar antes de seguir.

## 10 · Retirada

Desactivar las claves (`aws iam update-access-key --status Inactive`) corta el acceso en el acto y no afecta al ERP. Borrar el bucket solo es posible cuando venzan las retenciones, o con el permiso especial de administrador: es una operación destructiva con autorización propia.
