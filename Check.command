#!/bin/sh
cd -P "$(dirname "$0")" || exit 1
printf 'Проверка Ollama без загрузки моделей. Для теста генерации есть CheckAI.command.\n'
/bin/sh ./Start.command --ai-status || printf 'Генератор по правилам доступен и без Ollama.\n'
printf '\nПроверка удалённого урока на временных данных…\n'
/bin/sh ./Start.command --check
result=$?
if [ -t 0 ]; then
    printf '\nНажмите Enter, чтобы закрыть окно. '
    read -r reply
fi
exit "$result"
