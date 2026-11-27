#!/usr/bin/env bash
# Démo du mini-projet (retraits). Démarrer l'API avec un délai court :
#   docker compose down -v && MADAPAY_DELAI_RETRAIT=10 docker compose up -d   (depuis madapay/)
B=${B:-http://localhost:8080}
ATTENTE=${ATTENTE:-16}

titre() { echo; echo "=== $1"; }
jeton() {
  curl -s -X POST "$B/auth/token" -H 'Content-Type: application/json' \
    -d "{\"telephone\":\"$1\",\"code_pin\":\"$2\"}" | jq -r .access_token
}
appel() { # appel <jeton> <méthode> <chemin> [corps]
  local args=(-s -w '\n%{http_code}' -X "$2" "$B$3" -H "Authorization: Bearer $1")
  [ -n "$4" ] && args+=(-H 'Content-Type: application/json' -d "$4")
  local reponse statut
  reponse=$(curl "${args[@]}")
  statut=$(tail -n1 <<< "$reponse")
  DERNIER=$(sed '$d' <<< "$reponse")
  if [ "$statut" -lt 400 ]; then
    echo "HTTP $statut $(jq -c '{id, statut, montant, frais, total_debite, code} | del(..|nulls)' <<< "$DERNIER")"
  else
    echo "HTTP $statut $(jq -c '{code, detail}' <<< "$DERNIER")"
  fi
}
compte_de() { curl -s "$B/comptes" -H "Authorization: Bearer $1" | jq -r '.elements[0].id'; }
solde() { echo "solde : $(curl -s "$B/comptes/$2" -H "Authorization: Bearer $1" | jq .solde) Ar"; }

CLIENT=$(jeton 0321111111 1111); AGENT=$(jeton 0384444444 4444)
MIORA=$(jeton 0346666666 6666); PLAFOND=$(jeton 0347777777 7777)
CID=$(compte_de "$CLIENT"); MID=$(compte_de "$MIORA"); PID=$(compte_de "$PLAFOND")

titre "1. Le client (Rasoa) crée un retrait de 20 000 Ar"
solde "$CLIENT" "$CID"
appel "$CLIENT" POST /retraits "{\"compte_id\":\"$CID\",\"montant\":20000}"
CODE=$(jq -r .code <<< "$DERNIER")
solde "$CLIENT" "$CID"

titre "2. L'agent valide le retrait avec le code $CODE"
appel "$AGENT" POST /retraits/validation "{\"code\":\"$CODE\"}"

titre "3. Le même code une seconde fois (usage unique)"
appel "$AGENT" POST /retraits/validation "{\"code\":\"$CODE\"}"

titre "4. Un code inconnu"
appel "$AGENT" POST /retraits/validation '{"code":"000000"}'

titre "5. Droits insuffisants"
appel "$CLIENT" POST /retraits/validation "{\"code\":\"$CODE\"}"
appel "$AGENT" POST /retraits "{\"compte_id\":\"$CID\",\"montant\":20000}"
appel "$CLIENT" POST /retraits "{\"compte_id\":\"$MID\",\"montant\":20000}"

titre "6. Solde insuffisant (Miora a 5 000 Ar)"
appel "$MIORA" POST /retraits "{\"compte_id\":\"$MID\",\"montant\":10000}"

titre "7. Plafond journalier commun (compte plafond) : 1 500 000 puis 600 000 Ar"
appel "$PLAFOND" POST /retraits "{\"compte_id\":\"$PID\",\"montant\":1500000}"
appel "$PLAFOND" POST /retraits "{\"compte_id\":\"$PID\",\"montant\":600000}"

titre "8. Code expiré : retrait de 10 000 Ar, puis attente de $ATTENTE s"
appel "$CLIENT" POST /retraits "{\"compte_id\":\"$CID\",\"montant\":10000}"
RID=$(jq -r .id <<< "$DERNIER"); CODE2=$(jq -r .code <<< "$DERNIER")
solde "$CLIENT" "$CID"
sleep "$ATTENTE"
solde "$CLIENT" "$CID"
appel "$CLIENT" GET "/retraits/$RID"
appel "$AGENT" POST /retraits/validation "{\"code\":\"$CODE2\"}"

titre "9. Historique de Rasoa"
curl -s "$B/comptes/$CID/transactions?tri=date" -H "Authorization: Bearer $CLIENT" \
  | jq -r '.elements[] | "\(.date[11:19])  \(.type)  \(.montant) Ar  \(.statut)"'
