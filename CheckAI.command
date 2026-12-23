#!/bin/sh
cd -P "$(dirname "$0")" || exit 1
printf 'Автопроверки этапа 2.1 и пять тем на локальной модели. Загрузка моделей и публикация отключены.\n'
/bin/sh ./Start.command --check-ai "${1:-qwen3:4b}"
result=$?
if [ -t 0 ]; then
    printf '\nНажмите Enter, чтобы закрыть окно. '
    read -r reply
fi
exit "$result"
