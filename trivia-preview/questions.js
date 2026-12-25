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
  item('a6', 'Animals', 'Which animal uses a muscular trunk to lift food?', 'Elephant', 'Rhino', 'Hippo', 'Giraffe'),
  item('a7', 'Animals', 'Which of these animals has a tadpole stage?', 'Frog', 'Turtle', 'Lizard', 'Crocodile'),
  item('a8', 'Animals', 'Which Australian animal feeds mainly on eucalyptus leaves?', 'Koala', 'Kangaroo', 'Wombat', 'Platypus'),
  item('a9', 'Animals', 'Which mammal can fly by flapping its wings?', 'Bat', 'Flying squirrel', 'Sugar glider', 'Flying lemur'),
  item('a10', 'Animals', 'Which animal uses a blowhole on top of its head to breathe?', 'Humpback whale', 'Sea lion', 'Great white shark', 'Manatee'),
  item('a11', 'Animals', 'Which insect stores nectar in wax combs for its colony?', 'Honeybee', 'Worker termite', 'Ladybug', 'Monarch butterfly'),
  item('a12', 'Animals', 'Which big cat has a coat of dark stripes on orange fur?', 'Tiger', 'Leopard', 'Cheetah', 'Jaguar'),
  item('a13', 'Animals', 'Which animal has a shell made up of two hinged halves?', 'Clam', 'Snail', 'Crab', 'Sea turtle'),
  item('a14', 'Animals', 'What do we call a young horse in its first year?', 'Foal', 'Calf', 'Fawn', 'Kid'),
  item('a15', 'Animals', 'Which of these animals lays eggs?', 'Platypus', 'Otter', 'Seal', 'Beaver'),
  item('a16', 'Animals', 'What is the main food of giant pandas?', 'Bamboo', 'Pine cones', 'Berries', 'Acorns'),
  item('a17', 'Animals', 'Which group of animals has feathers?', 'Birds', 'Mammals', 'Amphibians', 'Insects'),
  item('a18', 'Animals', 'Which animal catches prey with a web of silk?', 'Garden spider', 'Praying mantis', 'Dragonfly', 'Scorpion'),
  item('a19', 'Animals', 'How many legs does a typical adult ant have?', 'Six', 'Four', 'Eight', 'Ten'),
  item('a20', 'Animals', 'Which animal has black and white stripes and hooves?', 'Zebra', 'Skunk', 'Badger', 'Ring-tailed lemur'),

  item('s1', 'Science', 'Which planet is closest to the Sun?', 'Mercury', 'Mars', 'Venus', 'Earth'),
  item('s2', 'Science', 'What is water called when it freezes solid?', 'Ice', 'Steam', 'Mist', 'Dew'),
  item('s3', 'Science', 'Which gas do people need to breathe?', 'Oxygen', 'Neon', 'Helium', 'Hydrogen'),
  item('s4', 'Science', 'What pulls a falling apple toward Earth?', 'Gravity', 'Friction', 'Magnetism', 'Buoyancy'),
  item('s5', 'Science', 'Which part of a sunflower absorbs soil water?', 'Roots', 'Petals', 'Seeds', 'Pollen'),
  item('s6', 'Science', 'Which planet is famous for its large, bright rings?', 'Saturn', 'Mars', 'Venus', 'Earth'),
  item('s7', 'Science', 'What turns a puddle into water vapor on a warm day?', 'Evaporation', 'Condensation', 'Freezing', 'Melting'),
  item('s8', 'Science', 'Which material is a good conductor of electricity at room temperature?', 'Copper', 'Dry wood', 'Rubber', 'Glass'),
  item('s9', 'Science', 'Which gas supplies the carbon plants use to make sugars?', 'Carbon dioxide', 'Oxygen', 'Helium', 'Nitrogen'),
  item('s10', 'Science', 'Which structure lets most plant cells keep a rigid shape?', 'Cell wall', 'Nucleus', 'Ribosome', 'Chloroplast'),
  item('s11', 'Science', 'What causes day and night on Earth?', 'Earth spinning', 'Earth orbiting the Sun', 'The Moon orbiting Earth', 'The Sun spinning'),
  item('s12', 'Science', 'What unit measures electric current?', 'Ampere', 'Volt', 'Watt', 'Ohm'),
  item('s13', 'Science', 'At sea level, what is the boiling point of pure water in Celsius?', '100 degrees', '50 degrees', '75 degrees', '150 degrees'),
  item('s14', 'Science', 'Which type of energy does a ball have because of its motion?', 'Kinetic', 'Chemical', 'Elastic potential', 'Nuclear'),
  item('s15', 'Science', 'Which waves cannot travel through a vacuum?', 'Sound waves', 'Light waves', 'Radio waves', 'X-rays'),
  item('s16', 'Science', 'What is the center of an atom called?', 'Nucleus', 'Electron', 'Proton', 'Neutron'),
  item('s17', 'Science', 'Which particle has a negative electric charge?', 'Electron', 'Proton', 'Neutron', 'Alpha particle'),
  item('s18', 'Science', 'Which rock forms when lava cools at the surface?', 'Basalt', 'Sandstone', 'Marble', 'Slate'),
  item('s19', 'Science', 'Which change of state forms droplets on the outside of a cold glass?', 'Condensation', 'Evaporation', 'Melting', 'Freezing'),
  item('s20', 'Science', 'Which force slows a sliding book as it rubs against a table?', 'Friction', 'Gravity', 'Magnetism', 'Buoyancy'),

  item('o1', 'Objects', 'Which screwdriver tip is a single flat blade?', 'Flathead', 'Phillips', 'Hex', 'Torx'),
  item('o2', 'Objects', 'Which instrument measures temperature?', 'Thermometer', 'Barometer', 'Stopwatch', 'Scale'),
  item('o3', 'Objects', 'Which instrument is built to view galaxies?', 'Telescope', 'Microscope', 'Stethoscope', 'Magnifying glass'),
  item('o4', 'Objects', 'Which tool has marks for measuring length?', 'Ruler', 'Whisk', 'Stopwatch', 'Sieve'),
  item('o5', 'Objects', 'Which needle is designed to point north?', 'Compass needle', 'Sewing needle', 'Record player needle', 'Knitting needle'),
  item('o6', 'Objects', 'Which kitchen tool drains water through holes while holding pasta?', 'Colander', 'Ladle', 'Rolling pin', 'Measuring cup'),
  item('o7', 'Objects', 'Which tool is designed to tighten a six-sided nut?', 'Wrench', 'Hammer', 'Wood chisel', 'Screwdriver'),
  item('o8', 'Objects', 'Which device measures air pressure for a weather forecast?', 'Barometer', 'Thermometer', 'Rain gauge', 'Wind vane'),
  item('o9', 'Objects', 'Which instrument has black and white keys and hammers that strike strings?', 'Piano', 'Organ', 'Accordion', 'Harpsichord'),
  item('o10', 'Objects', 'Which tool is designed to draw circles around a fixed point?', 'Drawing compass', 'Protractor', 'Set square', 'Straightedge'),
  item('o11', 'Objects', 'Which item uses a slider to join two rows of teeth on a jacket?', 'Zipper', 'Buckle', 'Snap fastener', 'Button'),
  item('o12', 'Objects', 'Which instrument helps a clinician listen to a heartbeat?', 'Stethoscope', 'Thermometer', 'Otoscope', 'Reflex hammer'),
  item('o13', 'Objects', 'Which tool has a bubble in a tube to check whether a shelf is horizontal?', 'Spirit level', 'Tape measure', 'Plumb line', 'Carpenter square'),
  item('o14', 'Objects', 'Which item is designed to protect a finger while pushing a sewing needle?', 'Thimble', 'Pin cushion', 'Spool', 'Bobbin'),
  item('o15', 'Objects', 'Which kitchen tool turns a block of cheese into thin shreds by rubbing?', 'Grater', 'Whisk', 'Potato masher', 'Garlic press'),
  item('o16', 'Objects', 'Which device turns a paper photo into a digital file by reading it line by line?', 'Flatbed scanner', 'Laser printer', 'Projector', 'Computer monitor'),
  item('o17', 'Objects', 'Which tool has a curved split end designed to pull nails from wood?', 'Claw hammer', 'Rubber mallet', 'Wood saw', 'Hand drill'),
  item('o18', 'Objects', 'Which device is designed to measure a short race to fractions of a second?', 'Stopwatch', 'Hourglass', 'Sundial', 'Wall clock'),
  item('o19', 'Objects', 'Which weather instrument collects rainfall in a marked container?', 'Rain gauge', 'Wind vane', 'Kitchen scale', 'Thermostat'),
  item('o20', 'Objects', 'Which part of a bicycle runs over toothed gears to drive the rear wheel?', 'Chain', 'Spoke', 'Brake cable', 'Handlebar'),

  item('g1', 'Geography', 'Which ocean covers the most area?', 'Pacific', 'Atlantic', 'Indian', 'Arctic'),
  item('g2', 'Geography', 'Which continent is Brazil on?', 'South America', 'Africa', 'Asia', 'Europe'),
  item('g3', 'Geography', 'What is the capital of France?', 'Paris', 'Madrid', 'Rome', 'Berlin'),
  item('g4', 'Geography', 'Which country is home to Mount Fuji?', 'Japan', 'China', 'Nepal', 'Thailand'),
  item('g5', 'Geography', 'Which continent contains the Sahara?', 'Africa', 'Asia', 'Australia', 'North America'),
  item('g6', 'Geography', 'Which river flows through Cairo in Egypt?', 'Nile', 'Amazon', 'Danube', 'Ganges'),
  item('g7', 'Geography', 'Which country has a boot-shaped peninsula extending into the Mediterranean?', 'Italy', 'Spain', 'Portugal', 'Croatia'),
  item('g8', 'Geography', 'Which city is the capital of Canada?', 'Ottawa', 'Toronto', 'Vancouver', 'Montreal'),
  item('g9', 'Geography', 'Which continent contains the South Pole?', 'Antarctica', 'Australia', 'South America', 'Africa'),
  item('g10', 'Geography', 'Which mountain range includes Mount Everest?', 'Himalayas', 'Andes', 'Alps', 'Rockies'),
  item('g11', 'Geography', 'Which ocean lies between eastern North America and western Europe?', 'Atlantic', 'Pacific', 'Indian', 'Southern'),
  item('g12', 'Geography', 'Which country is home to the Great Barrier Reef?', 'Australia', 'Indonesia', 'New Zealand', 'South Africa'),
  item('g13', 'Geography', 'Which city stands on the River Thames in England?', 'London', 'Liverpool', 'Manchester', 'Birmingham'),
  item('g14', 'Geography', 'Which country shares a land border with both Canada and Mexico?', 'United States', 'Guatemala', 'Belize', 'Costa Rica'),
  item('g15', 'Geography', 'Which imaginary line divides Earth into northern and southern halves?', 'Equator', 'Prime meridian', 'Tropic of Cancer', 'Arctic Circle'),
  item('g16', 'Geography', 'Which country contains the city of Barcelona on the Mediterranean coast?', 'Spain', 'France', 'Italy', 'Greece'),
  item('g17', 'Geography', 'Which desert lies along the Pacific coast of northern Chile?', 'Atacama', 'Gobi', 'Kalahari', 'Mojave'),
  item('g18', 'Geography', 'Which continent is home to the Andes mountain range?', 'South America', 'North America', 'Europe', 'Asia'),
  item('g19', 'Geography', 'Which country has Wellington as its capital?', 'New Zealand', 'Australia', 'Fiji', 'Samoa'),
  item('g20', 'Geography', 'Which sea separates southern Europe from northern Africa?', 'Mediterranean Sea', 'Black Sea', 'Red Sea', 'Baltic Sea'),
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
