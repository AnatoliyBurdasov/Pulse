"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { guessKind, kindOf } = require("./frontend/kinds");

test("тип работы определяется по сроку сдачи, названию и режиму экзамена", () => {
  for (const [work, kind] of [
    [{ title: "ДЗ: еда" }, "homework"], [{ title: "Homework 3" }, "homework"], [{ title: "Unit 2 (д/з)" }, "homework"],
    [{ title: "Past Simple", hasHomework: true }, "homework"], [{ title: "Домашнее задание — тест" }, "homework"],
    [{ title: "Тест по Past Simple" }, "test"], [{ title: "Контрольная работа" }, "test"], [{ title: "Unit test 1" }, "test"],
    [{ title: "Unit 5", control: { mode: "exam" } }, "test"],
    [{ title: "Разминка" }, "class"], [{ title: "Работа над ошибками: тест" }, "training"],
    [{ title: "Домашняя работа 5" }, "homework"], [{ title: "Домашка" }, "homework"], [{ title: "Домашние задания: еда" }, "homework"],
    [{ title: "Аудирование A2: домашние питомцы" }, ""], [{ title: "Домашние животные" }, ""], [{ title: "Домашние работники" }, ""],
    [{ title: "Протест" }, ""], [{ title: "Testimony" }, ""], [{ title: "Мдз" }, ""], [{ title: "Past Simple" }, ""],
  ]) assert.equal(guessKind(work), kind, work.title);
  assert.equal(kindOf({ title: "ДЗ", kind: "test" }), "test", "ручной выбор главнее");
});
