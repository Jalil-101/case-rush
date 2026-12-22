// Each unique choice label is also its stable key, independent of button order.
function item(id, topic, prompt, answer, ...others) {
  return { id, topic, prompt, answer, choices: [answer, ...others] }
}

export const bank = [
  item('a1', 'Animals', 'Which of these is a reptile?', 'Turtle', 'Frog', 'Salmon', 'Rabbit'),
  item('a2', 'Animals', 'Which animal has eight arms?', 'Octopus', 'Lobster', 'Tuna', 'Seal'),
  item('a3', 'Animals', 'Which of these is a mammal?', 'Dolphin', 'Trout', 'Shark', 'Seahorse'),
  item('a4', 'Animals', 'Which insect grows from a caterpillar?', 'Butterfly', 'Beetle', 'Dragonfly', 'Bee'),
  item('a5', 'Animals', 'Which flightless bird nests in Antarctica?', 'Emperor penguin', 'Ostrich', 'Emu', 'Kiwi'),

  item('s1', 'Science', 'Which planet is closest to the Sun?', 'Mercury', 'Mars', 'Venus', 'Earth'),
  item('s2', 'Science', 'What is water called when it freezes solid?', 'Ice', 'Steam', 'Mist', 'Dew'),
  item('s3', 'Science', 'Which gas do people need to breathe?', 'Oxygen', 'Neon', 'Helium', 'Hydrogen'),
  item('s4', 'Science', 'What pulls a falling apple toward Earth?', 'Gravity', 'Friction', 'Magnetism', 'Buoyancy'),
  item('s5', 'Science', 'Which part of a sunflower absorbs soil water?', 'Roots', 'Petals', 'Seeds', 'Pollen'),

  item('o1', 'Objects', 'Which screwdriver tip is a single flat blade?', 'Flathead', 'Phillips', 'Hex', 'Torx'),
  item('o2', 'Objects', 'Which instrument measures temperature?', 'Thermometer', 'Barometer', 'Stopwatch', 'Scale'),
  item('o3', 'Objects', 'Which instrument is built to view galaxies?', 'Telescope', 'Microscope', 'Stethoscope', 'Magnifying glass'),
  item('o4', 'Objects', 'Which tool has marks for measuring length?', 'Ruler', 'Whisk', 'Stopwatch', 'Sieve'),
  item('o5', 'Objects', 'Which needle is designed to point north?', 'Compass needle', 'Sewing needle', 'Record player needle', 'Knitting needle'),

  item('g1', 'Geography', 'Which ocean covers the most area?', 'Pacific', 'Atlantic', 'Indian', 'Arctic'),
  item('g2', 'Geography', 'Which continent is Brazil on?', 'South America', 'Africa', 'Asia', 'Europe'),
  item('g3', 'Geography', 'What is the capital of France?', 'Paris', 'Madrid', 'Rome', 'Berlin'),
  item('g4', 'Geography', 'Which country is home to Mount Fuji?', 'Japan', 'China', 'Nepal', 'Thailand'),
  item('g5', 'Geography', 'Which continent contains the Sahara?', 'Africa', 'Asia', 'Australia', 'North America')
]

function shuffle(items, random) {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const hold = copy[i]
    copy[i] = copy[j]
    copy[j] = hold
  }
  return copy
}

export function draw(previous = [], random = Math.random) {
  const excluded = new Set(previous.map(q => q.id))
  const pool = shuffle(bank.filter(q => !excluded.has(q.id)), random)
  const topics = new Set(pool.map(q => q.topic))
  const five = Array.from(topics, topic => pool.find(q => q.topic === topic))
  five.push(pool.find(q => !five.includes(q)))
  return shuffle(five, random).map(q => ({ ...q, choices: shuffle(q.choices, random) }))
}

// A new lock belongs to each displayed question, including after Play Again.
export function openQuestion(question, now = () => performance.now()) {
  const start = now()
  let locked = false
  return choice => {
    if (locked || !question.choices.includes(choice)) return null
    locked = true
    return { correct: choice === question.answer, ms: now() - start }
  }
}
