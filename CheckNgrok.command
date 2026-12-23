#!/bin/sh
cd -P "$(dirname "$0")" || exit 1
printf 'Проверяем ngrok на отдельной временной базе. Перед запуском завершите активный урок и тестовый ngrok.\n'
/bin/sh ./Start.command --check ngrok
result=$?
if [ -t 0 ]; then
    printf '\nНажмите Enter, чтобы закрыть окно. '
    read -r reply
fi
exit "$result"
