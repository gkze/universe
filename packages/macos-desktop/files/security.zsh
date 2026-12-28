#compdef security

# Only ask for public usage text. Looking up identities can activate tokens.
local context state state_descr curcontext="$curcontext"
local -a line
local -A opt_args
local -a specs subcommands
local name description

# Stop global option parsing at the command (notably -p for policy).
_arguments -C -s -A '-*' '-i[interactive mode]' '-l[run leaks before exit]' \
  '-p[set prompt]:prompt:' '-q[quiet]' '-v[verbose]' '-h[show help]' \
  '1:command:->commands' '*::argument:->args' && return

if [[ $state == commands || $words[1] == help ]]; then
  while read -r name description; do
    [[ -n $name ]] && subcommands+=("$name:${description%%.*}")
  done < <(/usr/bin/security help 2>&1)
  _describe -t commands 'security command' subcommands
  return
fi

# Complete configured paths, including names with spaces, and arbitrary files.
_security_keychains() {
  local -a chains
  local item
  while read -r item; do
    [[ -n $item ]] && chains+=("${(Q)item}")
  done < <(/usr/bin/security list-keychains 2>/dev/null)
  _alternative 'keychains:keychain:compadd -a chains' 'files:file:_files'
}

local chain=':keychain:_security_keychains'
local target="-k[select keychain]$chain"
local -a access partition
access=('-A[allow any application]' '*-T[allow application]:application:_files')
partition=('-S[allowed partition IDs]:partition list:' '-k[keychain password]:password:')
specs=('-h[show help]')
case $words[1] in
list-keychains | default-keychain | login-keychain)
  specs+=('-d[select domain]:domain:(user system common dynamic)' '-s[set keychain selection]')
  [[ $words[1] == list-keychains ]] && specs+=("*$chain") || specs+=("1$chain")
  ;;
create-keychain) specs+=('-P[prompt with GUI]' '-p[set password]:password:' '*:new keychain:_files') ;;
delete-keychain) specs+=("*$chain") ;;
lock-keychain) specs+=('(- *)-a[lock all keychains]' "1$chain") ;;
unlock-keychain) specs+=('-u[use GUI]' '-p[password]:password:' "1$chain") ;;
set-keychain-settings) specs+=('-l[lock on sleep]' '-u[lock on timeout]' '-t[timeout]:seconds:' "1$chain") ;;
set-keychain-password) specs+=('-o[old password]:password:' '-p[new password]:password:' "1$chain") ;;
show-keychain-info) specs+=("1$chain") ;;
dump-keychain)
  specs+=('-a[access control lists]' '-d[decrypted data]' '-i[edit access controls]' '-r[raw data]' "*$chain")
  ;;
create-keypair)
  specs+=('-a[algorithm]:algorithm:(rsa dh dsa fee)' '-s[key size]:bits:'
    '-f[valid from]:date:' '-t[valid until]:date:' '-d[validity]:days:'
    "$target" "$access[@]" '1:description:')
  ;;
*-generic-password* | *-internet-password*)
  specs+=('-a[account]:account:' '-c[creator]:creator:' '-C[type]:type:'
    '-D[kind]:kind:' '-j[comment]:comment:' '-l[label]:label:')
  if [[ $words[1] == *-internet-* ]]; then
    specs+=('-s[server]:server:_hosts' '-d[security domain]:domain:' '-p[path]:path:'
      '-P[port]:port:' '-r[protocol]:protocol:' '-t[authentication type]:type:')
  else
    specs+=('-s[service]:service:' '-G[generic attribute]:value:')
    [[ $words[1] == add-* ]] && specs+=('-p[legacy password option]:password:')
  fi
  case $words[1] in
  add-*) specs+=("$access[@]" '-U[update existing item]' '-w[password]:password:' '-X[hex password]:hex:' "1$chain") ;;
  set-*) specs+=("$partition[@]" "1$chain") ;;
  find-*) specs+=('-g[display password]' '-w[output only password]' "*$chain") ;;
  delete-*) specs+=("*$chain") ;;
  esac
  ;;
find-key | set-key-partition-list)
  specs+=('-a[application label]:label:' '-c[creator]:creator:' '-d[decrypt]' '-D[description]:description:'
    '-e[encrypt]' '-j[comment]:comment:' '-l[label]:label:' '-r[derive]' '-s[sign]'
    '-t[key type]:type:(symmetric public private)' '-u[unwrap]' '-v[verify]' '-w[wrap]')
  [[ $words[1] == find-key ]] && specs+=("*$chain") || specs+=("$partition[@]" "1$chain")
  ;;
add-certificates) specs+=("$target" '*:certificate:_files') ;;
find-certificate)
  specs+=('-a[all matches]' '-c[name]:name:' '-e[email]:email:' '-m[show email]'
    '-p[PEM output]' '-Z[show hashes]' "*$chain")
  ;;
find-identity)
  specs+=('*-p[policy]:policy:(basic ssl-client ssl-server smime eap ipsec ichat codesigning sys-default sys-kerberos-kdc macappstore appleID)'
    '-s[policy string]:string:' '-v[valid identities only]' "*$chain")
  ;;
delete-certificate | delete-identity)
  specs+=('-c[name]:name:' '-Z[certificate hash]:hash:' '-t[remove trust settings]' "*$chain")
  ;;
set-identity-preference | get-identity-preference)
  specs+=('-s[service]:service:' '-u[key usage]:usage:')
  if [[ $words[1] == set-* ]]; then
    specs+=('-n[clear preference]' '-c[identity]:common name:' '-Z[certificate hash]:hash:' "*$chain")
  else
    specs+=('-p[PEM output]' '-c[show common name]' '-Z[show hash]')
  fi
  ;;
create-db)
  specs+=('-a[disable autocommit]' '-g[attach to GUID]:GUID:(dl cspdl)' '-m[initial mode]:mode:'
    '-o[force openparams]' '-0[version zero openparams]' '1:database:_files')
  ;;
import | export)
  specs+=("$target" '-w[wrapped keys]' '-P[passphrase]:passphrase:')
  if [[ $words[1] == import ]]; then
    specs+=('1:input:_files' '-t[type]:type:(pub priv session cert agg)'
      '-f[format]:format:(openssl openssh1 openssh2 bsafe raw pkcs7 pkcs8 pkcs12 netscape pemseq)'
      '-x[non-extractable keys]' '*-a[extended attribute]:attribute:' "$access[@]")
  else
    specs+=('-t[type]:type:(certs allKeys pubKeys privKeys identities all)'
      '-f[format]:format:(openssl openssh1 openssh2 bsafe pkcs7 pkcs8 pkcs12 pemseq x509)'
      '-p[PEM output]' '-o[output]:file:_files')
  fi
  ;;
export-smartcard)
  specs+=('1:operation:(token)' '-i[card ID]:ID:' '-t[type]:type:(certs privKeys identities all)' '-e[export path]:path:_files')
  ;;
cms)
  specs=('-C[encrypt]' '-D[decode]' '-E[envelope]' '-S[sign]' '-c[detached content]:file:_files'
    '-h[email headers]:level:' '-n[suppress content]' '-r[recipients]:IDs:' '-G[signing time]'
    '-H[hash]:algorithm:(MD2 MD4 MD5 SHA1 SHA256 SHA384 SHA512)' '-N[signer]:nickname:'
    '-P[include capabilities]' '-T[omit content]' '-Y[encryption preference]:nickname:'
    '-Z[subject key ID]:hash:' '-e[envelope]:file:_files' "$target" '-i[input]:file:_files'
    '-o[output]:file:_files' '-p[password]:password:' '-s[single bytes]' '-u[certificate usage]:usage:' '-v[debug]')
  ;;
add-trusted-cert)
  specs+=('-d[admin domain]' '-r[result]:result:(trustRoot trustAsRoot deny unspecified)'
    '*-p[policy]:policy:(ssl smime codeSign IPSec iChat basic swUpdate pkgSign pkinitClient pkinitServer eap)'
    '-a[application]:application:_files' '-s[policy string]:string:' '*-e[allowed error]:error:(certExpired hostnameMismatch)'
    '-u[key usage]:usage:' "$target" '-i[input settings]:file:_files' '-o[output settings]:file:_files' '1:certificate:_files')
  ;;
remove-trusted-cert) specs+=('-d[admin domain]' '1:certificate:_files') ;;
dump-trust-settings | trust-settings-export | trust-settings-import)
  specs+=('-d[admin domain]')
  [[ $words[1] != trust-settings-import ]] && specs+=('-s[system domain]')
  [[ $words[1] != dump-trust-settings ]] && specs+=('1:settings:_files')
  ;;
user-trust-settings-enable) specs+=('-d[disable]' '-e[enable]') ;;
verify-cert)
  specs+=('*-c[certificate]:file:_files' '*-r[root certificate]:file:_files'
    '-p[policy]:policy:(basic ssl smime codeSign IPSec swUpdate pkgSign eap appleID macappstore timestamping)'
    '-C[client policy]' '-d[verification date]:date:' "*$target" '-n[name]:name:' '-N[ignore search list]'
    '-L[local only]' '-l[allow CA leaf]' '-e[email]:email:' '-s[SSL host]:host:_hosts' '-q[quiet]'
    '*-R[revocation]:option:(ocsp require offline)' '-P[PEM chain]' '-t[text output]' '-v[verbose]' '1:URL:_urls')
  ;;
authorize)
  specs+=('-u[allow interaction]' '-c[use login name]' '-C[use specified login]:login:_users'
    '-x[private credentials]' '-p[partial rights]' '-d[destroy rights]' '-P[preauthorize]'
    '-l[least privilege]' '-i[read authorization]' '-e[write authorization]' '-w[wait]' '*:right:')
  ;;
authorizationdb)
  specs+=('1:operation:(read write remove reset)')
  case $words[2] in
  reset) specs+=('2:volume UUID:') ;;
  write) specs+=('2:right:' '3:rule:(allow deny)') ;;
  *) specs+=('2:right:') ;;
  esac
  ;;
execute-with-privileges) specs+=('1:program:_command_names' '*:argument:_files') ;;
leaks) specs+=('-cycles[show cycles]' '-nocontext[omit context]' '-nostacks[omit stacks]' '-exclude[exclude symbol]:symbol:') ;;
error) specs+=('*:error code:') ;;
create-filevaultmaster-keychain) specs+=('-s[key size]:bits:(1024 2048 4096)' '-p[password]:password:' '1:new keychain:_files') ;;
smartcards) specs+=('1:operation:(token)' '-l[list disabled tokens]' '-e[enable]:token:' '-d[disable]:token:') ;;
translocate-*) specs+=('1:path:_files') ;;
requirement-evaluate) specs+=('1:requirements:' '*:DER certificate:_files') ;;
filevault) specs+=('1:command:(skip-sc-enforcement)' '2:volume UUID:' '3:operation:(set reset status)') ;;
platformsso) specs+=('1:command:(bypass-login-policy)' '-u[user]:user:_users' '-v[volume UUID]:UUID:') ;;
esac
_arguments "$specs[@]"
